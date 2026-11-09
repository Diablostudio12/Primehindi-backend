import 'dotenv/config';
import serverless from 'serverless-http';
import { app, initApp } from '../../src/server.js';
import { mountAllFeatures } from '../../src/start.js';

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
