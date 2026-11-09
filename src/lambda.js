import 'dotenv/config';
import serverless from 'serverless-http';
import { app, initApp } from './server.js';
import { mountAllFeatures } from './start.js';

let cachedHandler;

export const handler = async (event, context) => {
  if (context) {
    context.callbackWaitsForEmptyEventLoop = false;
  }
  if (!cachedHandler) {
    mountAllFeatures(app);
    await initApp();
    cachedHandler = serverless(app);
  }
  return cachedHandler(event, context);
};
