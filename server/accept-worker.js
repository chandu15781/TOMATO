import { parentPort, workerData } from 'node:worker_threads';
import { acceptOffer } from './dispatch.js';
import { db } from './db.js';
try {
  const order=acceptOffer(workerData.rider,workerData.offer);
  parentPort.postMessage({ok:true,order:order.id,rider:order.rider_id});
} catch(error) {
  parentPort.postMessage({ok:false,status:error.status,message:error.message});
} finally { db.close(); }
