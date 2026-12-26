import { readOrderTimeline } from '../models/orders.js';

function stageSince(order, timeline, status) {
  const match = [...timeline].reverse().find(e => e.kind === 'order.status' && e.payload?.status === status);
  return match ? match.created_at : order.updated_at;
}

const TOOL_SPECS = [
  {
    type: 'function',
    function: {
      name: 'get_order_status',
      description: 'Read live order status, payment status, assigned rider, and ETA from the database.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string' } },
        required: ['order_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_order_timeline',
      description: 'Read recorded order lifecycle events and timestamps from the database.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string' } },
        required: ['order_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'classify_delay',
      description: 'Classify whether an order is delayed and determine the operational root cause from real timestamps.',
      parameters: {
        type: 'object',
        properties: { order_id: { type: 'string' } },
        required: ['order_id']
      }
    }
  }
];

function runTool(name, args) {
  const { order, timeline } = readOrderTimeline(args.order_id);
  const now = Date.now();
  if (name === 'get_order_status') {
    return {
      order_id: order.id,
      status: order.status,
      payment_status: order.payment_status,
      total: order.total,
      restaurant: order.restaurant,
      rider: order.rider ? { id: order.rider.id, name: order.rider.name, lat: order.rider.lat, lng: order.rider.lng } : null,
      eta_minutes: order.eta_minutes
    };
  }
  if (name === 'get_order_timeline') {
    return {
      order_id: order.id,
      event_count: timeline.length,
      events: timeline.map(e => ({ kind: e.kind, payload: e.payload, at: new Date(e.created_at).toISOString() }))
    };
  }
  if (name === 'classify_delay') {
    const totalMinutes = Math.max(0, Math.floor((now - order.created_at) / 60000));
    const stageStart = stageSince(order, timeline, order.status);
    const stageMinutes = Math.max(0, Math.floor((now - stageStart) / 60000));
    const offerExpiries = timeline.filter(e => e.kind === 'offer.expired').length;
    const assignedEvent = [...timeline].reverse().find(e => e.kind === 'rider.assigned');
    const minutesSinceAssigned = assignedEvent ? Math.max(0, Math.floor((now - assignedEvent.created_at) / 60000)) : null;

    let category = 'on_track';
    let isDelayed = false;
    let summary = 'Order is progressing normally.';

    if (order.status === 'CANCELLED') {
      category = 'cancelled';
      summary = 'Order was cancelled.';
    } else if (order.status === 'DELIVERED') {
      category = 'completed';
      summary = 'Order has been delivered.';
    } else if (order.status === 'PLACED' && order.payment_status !== 'SUCCEEDED') {
      category = 'payment_pending';
      isDelayed = stageMinutes >= 5;
      summary = `Awaiting payment confirmation (${order.payment_status.toLowerCase()}).`;
    } else if (order.status === 'PLACED') {
      isDelayed = stageMinutes >= 5;
      category = isDelayed ? 'restaurant_acceptance_delay' : 'awaiting_restaurant_acceptance';
      summary = isDelayed
        ? `Restaurant has not accepted the order after ${stageMinutes} minutes.`
        : 'Order is paid and awaiting restaurant acceptance.';
    } else if (order.status === 'ACCEPTED') {
      isDelayed = stageMinutes >= 15;
      category = isDelayed ? 'prep_delay' : 'food_preparation';
      summary = isDelayed
        ? `Food preparation has exceeded ${stageMinutes} minutes.`
        : 'Restaurant is preparing the order.';
    } else if (order.status === 'READY' && !order.rider_id) {
      isDelayed = stageMinutes >= 3 || offerExpiries > 0;
      category = isDelayed ? 'dispatch_delay' : 'awaiting_rider_assignment';
      summary = offerExpiries > 0
        ? `No rider has accepted yet (${offerExpiries} offer${offerExpiries === 1 ? '' : 's'} expired).`
        : isDelayed
          ? `Order has waited ${stageMinutes} minutes for an available rider.`
          : 'Order is ready and queued for rider dispatch.';
    } else if (order.status === 'READY' && order.rider_id) {
      isDelayed = (minutesSinceAssigned ?? stageMinutes) >= 10;
      category = isDelayed ? 'pickup_delay' : 'rider_en_route_to_pickup';
      summary = isDelayed
        ? `Rider ${order.rider?.name || order.rider_id} has not picked up the order after ${minutesSinceAssigned ?? stageMinutes} minutes.`
        : `Rider ${order.rider?.name || order.rider_id} is heading to the restaurant for pickup.`;
    } else if (order.status === 'PICKED_UP') {
      isDelayed = stageMinutes >= 20;
      category = isDelayed ? 'transit_delay' : 'in_transit';
      summary = isDelayed
        ? `Delivery transit has taken ${stageMinutes} minutes.`
        : `Rider ${order.rider?.name || order.rider_id} is on the way to the drop-off.`;
    }

    return {
      order_id: order.id,
      status: order.status,
      category,
      is_delayed: isDelayed,
      stage_minutes: stageMinutes,
      total_minutes: totalMinutes,
      offer_expiries: offerExpiries,
      summary
    };
  }
  throw new Error(`Unknown tool: ${name}`);
}

function buildDeterministicAnswer(question, statusInfo, delayInfo) {
  const q = question.toLowerCase();
  const statusLabel = statusInfo.status.toLowerCase().replaceAll('_', ' ');
  const isLateQuestion = /\b(late|delay|delayed|slow|taking so long|why|wait|waiting|stuck)\b/.test(q);
  const isPaymentQuestion = /\b(pay|paid|payment|charge|charged|card)\b/.test(q);

  if (isPaymentQuestion) {
    return `Order ${statusInfo.order_id} has payment status ${statusInfo.payment_status.toLowerCase()} (total $${Number(statusInfo.total).toFixed(2)}) and order status ${statusLabel}.`;
  }
  if (isLateQuestion) {
    const riderNote = statusInfo.rider
      ? ` Assigned rider: ${statusInfo.rider.name}${statusInfo.eta_minutes ? ` (ETA ~${statusInfo.eta_minutes} min)` : ''}.`
      : ' No rider is assigned yet.';
    const expiryNote = delayInfo.offer_expiries > 0
      ? ` ${delayInfo.offer_expiries} rider offer(s) expired before acceptance.`
      : '';
    return `Order ${statusInfo.order_id} is currently ${statusLabel}. Reason: ${delayInfo.category.replaceAll('_', ' ')}. ${delayInfo.summary}${expiryNote}${riderNote} Time in current stage: ${delayInfo.stage_minutes} min (total open: ${delayInfo.total_minutes} min).`;
  }
  const riderText = statusInfo.rider
    ? ` Rider ${statusInfo.rider.name} is assigned${statusInfo.eta_minutes ? ` with an estimated arrival in ~${statusInfo.eta_minutes} min` : ''}.`
    : ' No rider is assigned yet.';
  return `Order ${statusInfo.order_id} is ${statusLabel}.${riderText} ${delayInfo.summary}`;
}

async function runLlmWithTools(orderId, question, toolTrace) {
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseUrl = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.AI_MODEL || 'gpt-4o-mini';

  const messages = [
    {
      role: 'system',
      content: 'You are Tomato delivery support. ALWAYS call tools to inspect the order before answering. Never invent or guess an order status, ETA, or rider name. Cite only facts returned by tools.'
    },
    { role: 'user', content: `Order ID: ${orderId}\nQuestion: ${question}` }
  ];

  for (let step = 0; step < 3; step++) {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({ model, messages, tools: TOOL_SPECS, tool_choice: 'auto', temperature: 0 }),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const msg = data.choices?.[0]?.message;
    if (!msg) return null;
    messages.push(msg);

    if (!msg.tool_calls?.length) {
      return typeof msg.content === 'string' && msg.content.trim() ? msg.content.trim() : null;
    }

    for (const tc of msg.tool_calls) {
      let args = { order_id: orderId };
      try { args = { ...JSON.parse(tc.function.arguments || '{}'), order_id: orderId }; } catch { /* enforce requested order */ }
      const output = runTool(tc.function.name, args);
      toolTrace.push({ tool: tc.function.name, arguments: args });
      messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(output) });
    }
  }
  return null;
}

export async function answerSupportQuestion(orderId, question) {
  const toolCalls = [];
  let llmAnswer = null;
  try {
    llmAnswer = await runLlmWithTools(orderId, question, toolCalls);
  } catch {
    llmAnswer = null;
  }

  // Always ground response metadata using the real database tools.
  const statusInfo = runTool('get_order_status', { order_id: orderId });
  const timelineInfo = runTool('get_order_timeline', { order_id: orderId });
  const delayInfo = runTool('classify_delay', { order_id: orderId });

  if (!toolCalls.some(t => t.tool === 'get_order_status')) toolCalls.push({ tool: 'get_order_status', arguments: { order_id: orderId } });
  if (!toolCalls.some(t => t.tool === 'get_order_timeline')) toolCalls.push({ tool: 'get_order_timeline', arguments: { order_id: orderId } });
  if (!toolCalls.some(t => t.tool === 'classify_delay')) toolCalls.push({ tool: 'classify_delay', arguments: { order_id: orderId } });

  const answer = llmAnswer || buildDeterministicAnswer(question, statusInfo, delayInfo);

  return {
    answer,
    status: statusInfo.status,
    reason: delayInfo.category,
    delay: delayInfo.is_delayed,
    delay_classification: {
      category: delayInfo.category,
      is_delayed: delayInfo.is_delayed,
      stage_minutes: delayInfo.stage_minutes,
      total_minutes: delayInfo.total_minutes,
      offer_expiries: delayInfo.offer_expiries,
      summary: delayInfo.summary
    },
    tool_calls: toolCalls,
    source: { order_id: statusInfo.order_id, events: timelineInfo.event_count },
    tool: 'get_order_status,get_order_timeline,classify_delay',
    mode: llmAnswer ? 'llm_tools' : 'deterministic_tools'
  };
}
