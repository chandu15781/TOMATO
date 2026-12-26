import { verifyWebhookSignature, processPaymentWebhook } from '../services/payments.js';

export function paymentWebhook(req, res) {
  verifyWebhookSignature(req.rawBody, req.get('X-Signature'));
  const result = processPaymentWebhook(req.body);
  res.json(result);
}
