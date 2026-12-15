const { app } = require('electron');

app.commandLine.appendSwitch('no-sandbox');

app.whenReady().then(async () => {
  try {
    require('./database.test');
    await require('./record-actions.test')();
    app.exit(0);
  } catch (err) {
    console.error('Test error:', err);
    app.exit(1);
  }
});
