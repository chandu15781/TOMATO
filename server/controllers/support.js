import { getOrder, assertOrderAccess } from '../models/orders.js';
import { answerSupportQuestion } from '../services/support.js';
import { fail, label, text } from '../middleware/validation.js';

export async function askSupport(req, res, next) {
  try {
    const { order_id, question } = req.body || {};
    if (!label(order_id) || !text(question, 500)) {
      fail('Order ID and a question are required', 400, 'VALIDATION_ERROR');
    }
    const order = getOrder(order_id);
    assertOrderAccess(req.user, order);
    const result = await answerSupportQuestion(order_id, question);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
