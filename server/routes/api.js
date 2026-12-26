import { Router } from 'express';
import * as system from '../controllers/system.js';
import * as orders from '../controllers/orders.js';
import * as riders from '../controllers/riders.js';
import * as overview from '../controllers/overview.js';
import * as tracking from '../controllers/tracking.js';
import * as support from '../controllers/support.js';
import * as payments from '../controllers/payments.js';
import * as evalHooks from '../controllers/eval.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();
const apiLimiter = rateLimit();

router.use(apiLimiter);

// Public health, webhook (HMAC-verified), eval hook (env-gated), and local demo auth.
router.get('/health', system.health);
router.post('/auth/demo-token', system.demoToken);
router.post('/eval/actors', evalHooks.createEvalActors);
router.post('/payments/webhook', payments.paymentWebhook);

// Authenticated routes (JWT required).
router.use(requireAuth);

router.post('/orders', requireRole('customer', 'admin'), orders.createOrder);
router.post('/orders/:id/status', requireRole('customer', 'restaurant', 'rider', 'admin'), orders.changeStatus);
router.post('/orders/:id/demo-pay', requireRole('customer', 'admin'), orders.demoPayOrder);
router.get('/orders/:id', requireRole('customer', 'restaurant', 'rider', 'admin'), orders.readOrder);
router.get('/orders', requireRole('customer', 'restaurant', 'rider', 'admin'), orders.listOrders);
router.get('/orders/:id/track', requireRole('customer', 'restaurant', 'rider', 'admin'), tracking.trackOrder);

router.post('/riders', requireRole('admin'), riders.registerRider);
router.get('/riders', requireRole('rider', 'admin'), riders.listRiders);
router.post('/riders/:id/location', requireRole('rider', 'admin'), riders.recordLocation);
router.get('/riders/:id/offers', requireRole('rider', 'admin'), riders.listOffers);
router.post('/riders/:id/offers/:offerId/accept', requireRole('rider', 'admin'), riders.acceptRiderOffer);

router.get('/overview', requireRole('admin'), overview.overview);
router.get('/live', requireRole('admin'), tracking.liveWorkspace);
router.post('/support/ask', requireRole('customer', 'restaurant', 'rider', 'admin'), support.askSupport);

export default router;
