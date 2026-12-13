const { app } = require('electron');

app.commandLine.appendSwitch('no-sandbox');

app.on('ready', () => {
  try {
    require('./database.test');
    app.exit(0);
  } catch (err) {
    console.error('Test error:', err);
    app.exit(1);
  }
});
