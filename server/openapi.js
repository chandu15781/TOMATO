const response = description => ({ description });
const body = schema => ({ required: true, content: { 'application/json': { schema } } });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const str = { type: 'string' };
const num = { type: 'number' };
const int = { type: 'integer' };
const point = obj({ lat: num, lng: num });
const pathParam = name => ({ name, in: 'path', required: true, schema: str });
const secured = [{ bearerAuth: [] }];

const operation = (summary, schema, params = [], needsAuth = true) => ({
  summary,
  ...(needsAuth ? { security: secured } : {}),
  parameters: params,
  ...(schema ? { requestBody: body(schema) } : {}),
  responses: {
    200: response('Success'),
    400: response('Invalid request'),
    401: response('Unauthorized'),
    402: response('Payment required'),
    403: response('Forbidden'),
    404: response('Not found'),
    409: response('Conflict'),
    429: response('Rate limit exceeded')
  }
});

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Dispatch API',
    version: '2.0.0',
    description: 'Food delivery dispatch API with JWT RBAC, idempotent orders, signed payment webhooks, async dispatch queue, live SSE tracking, and tool-grounded support.'
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT'
      }
    },
    schemas: {
      Error: obj({
        error: obj({ code: str, message: str })
      })
    }
  },
  paths: {
    '/api/health': { get: operation('Service health', null, [], false) },
    '/api/eval/actors': {
      post: operation(
        'Provision test actors and JWT tokens (requires ENABLE_EVAL_HOOKS=true)',
        obj({ riders: int, restaurants: int, customers: int, near: point, rider_capacity: int }, []),
        [],
        false
      )
    },
    '/api/payments/webhook': {
      post: operation(
        'Signed payment provider webhook (HMAC-SHA256 X-Signature: t=<unix>,v1=<hex>)',
        obj({ id: str, type: str, data: obj({ order_id: str, amount: num }) }),
        [{ name: 'X-Signature', in: 'header', required: true, schema: str }],
        false
      )
    },
    '/api/orders': {
      get: operation('List orders scoped by caller role'),
      post: operation(
        'Create an order (idempotent)',
        obj(
          { customer: str, restaurant: str, restaurant_id: str, pickup: point, dropoff: point, total: num },
          ['restaurant', 'pickup', 'dropoff', 'total']
        ),
        [{ name: 'Idempotency-Key', in: 'header', required: true, schema: str }]
      )
    },
    '/api/orders/{id}': { get: operation('Get an order', null, [pathParam('id')]) },
    '/api/orders/{id}/status': {
      post: operation(
        'Transition an order status (payment must succeed before ACCEPTED)',
        obj({ status: { type: 'string', enum: ['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] } }),
        [pathParam('id')]
      )
    },
    '/api/orders/{id}/track': {
      get: {
        ...operation('Subscribe to real-time order updates and ETA as SSE (supports ?token= for EventSource)', null, [
          pathParam('id'),
          { name: 'token', in: 'query', required: false, schema: str }
        ]),
        responses: {
          200: { description: 'Server-sent events', content: { 'text/event-stream': { schema: str } } }
        }
      }
    },
    '/api/riders': {
      get: operation('List riders (admin sees fleet; rider sees self)'),
      post: operation('Register a rider (admin)', obj({ name: str, capacity: int, lat: num, lng: num }))
    },
    '/api/riders/{id}/location': {
      post: operation('Record a rider location ping (rider self or admin)', point, [pathParam('id')])
    },
    '/api/riders/{id}/offers': {
      get: operation('List pending offers for a rider', null, [pathParam('id')])
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: operation('Accept a pending dispatch offer atomically', null, [pathParam('id'), pathParam('offerId')])
    },
    '/api/support/ask': {
      post: operation('Ask grounded order support backed by database tools and delay classification', obj({ order_id: str, question: str }))
    },
    '/api/overview': { get: operation('Operations dashboard snapshot (admin)') },
    '/api/live': { get: operation('Subscribe to workspace change events as SSE (admin)') }
  }
};
