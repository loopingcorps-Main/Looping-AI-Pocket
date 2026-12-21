# Developer-preview native acceptance checklist

This release is unsigned. Do not disable operating-system security controls. If the native launcher is blocked, record the reason and stop.

- Copy the complete future permitted package to a disposable writable USB/SSD.
- Launch the Personal workspace using its bundled native launcher and inspect the detected workspace.
- Complete setup, switch language and theme, check privacy status, verify preferences after reopen.
- Attempt a second instance and confirm only one workspace window.
- Close and prepare to eject; confirm owned processes exit before removing media.
- Reconnect or transfer the closed workspace and confirm relocation, workspace integrity and saved preferences.
- On a controlled offline test host, isolate the network and collect filesystem/network trace evidence separately.
- Record Windows version, package hash, storage filesystem, outcome and error when applicable; never use real confidential data.
- Treat a permitted native development window and a trusted signed portable package as distinct acceptance gates.

The AI, document and protected-storage features are not active in this preview.

