import React from 'react';
import { createRoot } from 'react-dom/client';
import { App, CustomerTrack } from './views/Workspace';
import './style.css';
const trackingId=location.pathname.match(/^\/track\/([^/]+)$/)?.[1];
createRoot(document.getElementById('root')).render(trackingId?<CustomerTrack orderId={decodeURIComponent(trackingId)}/>:<App/>);
