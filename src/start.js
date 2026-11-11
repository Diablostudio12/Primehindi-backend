// Entry point: mounts security layer and feature modules onto Express server.
import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerStudios } from './studios.js';
import { registerSecurity } from './security.js';
import { registerEngagement } from './engagement.js';
import { registerAdult } from './adult.js';
import { registerManga } from './manga.js';
import { registerDownloads } from './downloads.js';
import { registerAccount } from './account.js';
import { registerGithubMirror } from './github-mirror.js';
import { registerAnimeLookup } from './anime-lookup.js';

export function mountAllFeatures(targetApp) {
  try {
    registerSecurity(targetApp);
  } catch (e) {
    console.error('SECURITY LAYER FAILED TO LOAD; refusing to start:', e.message);
    throw e;
  }
  try {
    registerStudios(targetApp);
  } catch (e) {
    console.error('Studios feature failed to load:', e.message);
  }
  try {
    registerEngagement(targetApp);
  } catch (e) {
    console.error('Engagement feature failed to load:', e.message);
  }
  try {
    registerAdult(targetApp);
  } catch (e) {
    console.error('18+ feature failed to load:', e.message);
  }
  try {
    registerManga(targetApp);
  } catch (e) {
    console.error('Manga feature failed to load:', e.message);
  }
  try {
    registerDownloads(targetApp);
  } catch (e) {
    console.error('Download feature failed to load:', e.message);
  }
  try {
    registerAccount(targetApp);
  } catch (e) {
    console.error('Account feature failed to load:', e.message);
  }
  try {
    registerGithubMirror(targetApp);
  } catch (e) {
    console.error('GitHub mirror failed to load:', e.message);
  }
  try {
    registerAnimeLookup(targetApp);
  } catch (e) {
    console.error('Anime lookup feature failed to load:', e.message);
  }
}

const originalListen = express.application.listen;
express.application.listen = function patchedListen(...args) {
  express.application.listen = originalListen;
  try {
    registerSecurity(this);
  } catch (e) {
    console.error('SECURITY LAYER FAILED TO LOAD; refusing to start:', e.message);
    throw e;
  }
  mountAllFeatures(this);
  return originalListen.apply(this, args);
};

if (typeof process !== 'undefined' && process.argv && process.argv[1] && process.argv[1].endsWith('start.js')) {
  import('./server.js');
}
