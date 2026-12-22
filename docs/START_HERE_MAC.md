# Looping AI Pocket Personal — Mac testing

The same USB workspace contains the Windows launcher and a prepared Mac browser launcher for Apple Silicon and Intel. Mac execution has not yet been tested on a physical Mac. Use fictional or public documents during validation.

1. Plug the USB into the Mac and open **Looping AI Pocket Personal** in Finder.
2. Confirm Microsoft Edge or Google Chrome is already installed in Applications. The browser uses a separate USB profile. A compatible current macOS is required.
3. Open **Start Pocket Personal Mac.command**. If Finder cannot open the script because the exFAT filesystem does not expose executable permissions, open Terminal, type `/bin/bash ` (including the space), drag the launcher into Terminal, and press Return. Keep Terminal open. If macOS security denies the executable or mounted image, stop and record the message.
4. The first run verifies the official Node and universal Ollama archives and creates an APFS runtime image on the USB. Subsequent runs mount this image read-only. The first run can take several minutes. Model files and workspace data remain on the USB.
5. With password-protected USB data, the compatible bootstrap verifies and starts the staged privacy release if the old active Mac version is incompatible. Enter the same USB password in the local window, then choose the named profile. On a never-enrolled USB, use the verified 0.4.3 update and set up the password. After unlock, the selected Qwen model should load automatically in CPU mode when memory allows. No external model download is needed. If it does not load, record the actual error in Settings > AI Models.
6. Send `Reply with the colour of a clear daytime sky.` Then send `Réponds en français : combien font deux plus deux ?` Confirm genuine streaming, history and appropriate answers.
7. Import a fictional PDF, Word and Excel document, ask a precise question, and compare each citation with its source excerpt. Check document content and numbers manually.
8. For an offline test, disconnect network access before launching, repeat the chat, then reconnect when finished. Never modify macOS security settings.
9. Select **Close and prepare to eject**, close the browser window, and wait for Terminal to finish and the runtime image to detach. Use Finder's normal Eject action before unplugging the USB. If an image or USB remains busy, close the application normally and wait.

Record the Mac model, macOS version, Apple Silicon or Intel, free RAM, startup and load time, CPU response, citation accuracy, and whether shutdown and eject succeeded. Metal acceleration, native Electron execution, disconnected-network operation and complete host-write isolation require separate tests.

The app uses the pinned Node 24.24.0 and Ollama 0.40.24 artifacts. [Official Node release](https://nodejs.org/en/blog/release/v24.24.0). [Official Ollama artifacts](https://github.com/ollama/ollama/releases/expanded_assets/v0.40.24).
