// -----------------------------------------------------------------------------
// Entry point: SDK wiring only. Every handler is registered BEFORE connect(),
// and delegates to the AirApp (src/app.js).
//
// Environment variables provided by the Gladys supervisor, read by the SDK:
// GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN, GLADYS_INTEGRATION_SELECTOR.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { AirApp } from './src/app.js';
import { ACTIONS, FORECAST, LEVELS, MAX_CACHE_BYTES } from './src/constants.js';
import { FileStore } from './src/store.js';

const gladys = new GladysIntegration();
const file = (name, options) => new FileStore(`/data/uk-air-${name}.json`, { logger, ...options });
const app = new AirApp({
  gladys,
  store: file('state'),
  copies: {
    [LEVELS]: file('levels'),
    [FORECAST]: file('forecast', { maxBytes: MAX_CACHE_BYTES }),
  },
});
void app.init();

// --- Discovery: the places already read (no extra download) --------------------
gladys.onScanRequest(() => app.scan());

// --- A device was created: its values now (dated), not at the next read --------
gladys.onDeviceCreated((device) => app.deviceCreated(device));

// --- Configuration screen buttons -----------------------------------------------
gladys.onAction(ACTIONS.TEST, () => app.testConnection());
gladys.onAction(ACTIONS.SEARCH_STATIONS, (fields) => app.search(LEVELS, fields));
gladys.onAction(ACTIONS.SEARCH_PLACES, (fields) => app.search(FORECAST, fields));

// --- Configuration changed by the user -------------------------------------------
gladys.onConfigUpdated(async (config) => {
  logger.info('Configuration updated: restarting');
  await app.start(config);
});

// --- Connection lifecycle ---------------------------------------------------------
// A reconnection keeps the pace of the reads; it publishes the status, the
// Discovery tab and the current values (dated) again. A configuration Gladys
// does not give is asked again by a timer, with an error status.
gladys.on('connected', async () => {
  try {
    await app.connect(() => gladys.getConfig());
  } catch (err) {
    logger.error('Start failed', err);
  }
});
gladys.on('disconnected', () => app.stop());
gladys.handleShutdown(() => app.shutdown());

logger.info('Starting the UK air pollution integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
