const { runStreamWorker } = require('./stream-worker');
const { STREAM, GROUP, handleNotification } = require('./notifications');
runStreamWorker({ stream: STREAM, group: GROUP, handler: handleNotification }).catch(error => { console.error('Notification worker failed:', error.message); process.exitCode = 1; });
