// The fixed native launcher selects the trusted bootstrap only for a managed workspace.
// Electron path and privileged protocol setup must execute synchronously before ready.
if(process.env.POCKET_MANAGED_BOOTSTRAP==='1')require('./bootstrap.ts');
else require('./desktop.ts');
