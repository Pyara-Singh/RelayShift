const { runStreamWorker } = require('./stream-worker');
const { STREAM, GROUP, handleMessage } = require('./analytics');
runStreamWorker({ stream: STREAM, group: GROUP, handler: handleMessage }).catch(error => { console.error('Analytics worker failed:', error.message); process.exitCode = 1; });
