<img src="docs/icon.svg" width="96" alt="NabuEdit logo: an N made of cuneiform wedges on a sheet of paper with a curled corner">

# NabuEdit

A slim text editor for macOS and Windows. It does a few things well:

- **Format** JSON, JSON with comments, JSON5, YAML, XML, Markdown, HTML, CSS, SCSS, Less, JavaScript, TypeScript and
  GraphQL, and minify JSON.
- **Convert.** Sort the keys of JSON, JSON with comments and YAML, all or one level, turn one into the other, encode and decode Base64 and
  URLs, read a JWT.
- **Compare** two tabs, or a tab with the clipboard, in a dialog of its own. Both sides stay editable, and
  arrows copy a difference to either side. Binary files are compared byte by byte.
- **Kubernetes.** Open ConfigMaps and Secrets of your clusters, or single entries of them, as tabs, Secrets decoded, and compare them with each
  other or with a manifest. Change a single entry after a look at the difference. Read and follow the logs of pods and deployments. All of it goes through your installed `kubectl`.
- **Logs.** Filter by level, text or time range (`10:15`, `2026-12-17 10:15`, `-15m`, or from the line at the cursor),
  with stack traces kept whole, fold all stack
  traces at once, and follow a growing file. German Java level names are understood too.
- **Hex.** View and edit any file as bytes, and switch a text between both forms.
- **Forget.** Text lives in memory only. There is no autosave, no session restore, no telemetry.
  Files are written only when you save, apart from backups of changed cluster objects. The only network access is the update
  check, if you agree, and `kubectl` when you open objects of a cluster.

Syntax colours also for AsciiDoc, logs, shell, PowerShell, batch, SQL, INI, TOML, properties, `.env`, Dockerfiles,
Terraform/HCL, Helm templates, Java, Kotlin, Python, Go, Protocol Buffers and CSV/TSV, whose columns each get a colour of
their own. Formatting a log expands its JSON lines. Drop files onto the window to open them.

Built with [Tauri 2](https://tauri.app) and the [Monaco Editor](https://github.com/microsoft/monaco-editor).
The user interface is in German or English. It follows the system unless the settings say otherwise; a change
takes effect at the next start.

![A log with its stack traces folded](docs/screenshot.png)

## Where the name comes from

**NabuEdit** is named after **Nabu**, the Mesopotamian god of writing, scribes and wisdom. In Babylonia and
Assyria he was the scribe of the gods, who recorded on the Tablet of Destinies what was to happen. His main
temple, the Ezida, stood in Borsippa near Babylon.

Nabu's symbol was the **stylus**, the tool that pressed cuneiform into clay tablets. The design of NabuEdit
follows from it:

- **The wedge N:** the logo is made of two cuneiform wedges, joined by a diagonal to form an N.
- **The wedge cursor:** the text cursor is an upright wedge, a digital stylus.
- **The file type marks:** wedges in different colours tell the formats apart.

The name fits the purpose: as Nabu's scribes kept knowledge on clay tablets, NabuEdit writes, reads and
compares configuration files, logs and Kubernetes manifests today.

## Made with Claude Code

This app was written entirely with [Claude Code](https://claude.com/claude-code), Anthropic's coding agent:
the code, the tests, the build and this documentation.

## Shortcuts

| Action | macOS | Windows |
|---|---|---|
| New tab / close tab | ⌘N / ⌘W | Ctrl+N / Ctrl+W |
| Open / save / save as | ⌘O / ⌘S / ⇧⌘S | Ctrl+O / Ctrl+S / Ctrl+Shift+S |
| Format document | ⇧⌥F | Shift+Alt+F |
| Compare tabs | ⇧⌘D | Ctrl+Shift+D |
| Compare with clipboard | ⌥⌘D | Ctrl+Alt+D |
| Next / previous difference | F7 / ⇧F7 | F7 / Shift+F7 |
| Next / previous tab | ⌃Tab / ⌃⇧Tab | Ctrl+Tab / Ctrl+Shift+Tab |
| Text / hex view | ⇧⌘H | Ctrl+Shift+H |
| Filter lines | ⇧⌘L | Ctrl+Shift+L |
| Settings | ⌘, | Ctrl+, |
| Command palette | F1 | F1 |

Tip: format both sides before comparing. The comparison has a button for it.

## From the terminal

On macOS, save this as `nabuedit` in a folder on your `PATH` and make it executable:

```sh
#!/bin/sh
exec /Applications/NabuEdit.app/Contents/MacOS/nabuedit --cli "$@"
```

`nabuedit file.yaml` opens a file. With `--wait` the command returns once the file's tab is closed, so
`KUBE_EDITOR="nabuedit --wait" kubectl edit …` works.

## Settings

The dialog covers the language, appearance, line wrapping (at the window edge or at a column of your choice),
indentation, the line width for formatting, the sort formats, clean-ups on save, comparing, following
logs and folding their stack traces, the paths to `kubectl` and the kubeconfig, and the hex view. The values are stored in `settings.json` in the app's config folder.

## Good to know

- The encoding is detected and can be changed per file in the status bar, either to read the file again or to
  convert it. Available are UTF-8, UTF-16 and common single-byte encodings. Text that is not Unicode opens as
  Windows-1252, binary files open in the hex view. The choice lasts until the tab is closed.
- A byte order mark and LF/CRLF are kept. Files with mixed line endings are unified on save, with a notice.
- Log files of several hundred megabytes open in seconds; 600 MB needs about 3 GB of memory.
  Comparing stops at 50 MB per side.
- When another program changes an open file, its tab shows ↻ and the reload button becomes active. Nothing is
  reloaded by itself, except for followed logs. Saving such a file asks first.
- Logs open at their end. New lines only move the view when it already shows the end.
- *Readable View* shows lines in logfmt, JSON or klog with time, level and message in front; other lines stay as they are.
  The settings take a pattern such as `{time} {level} {trace_id}  {message}  {rest}`. The view is read-only, and the file
  and what you save keep the original text.
- Following logs and folding their stack traces are settings for all logs, also from the toolbar. Only the
  active tab is followed; the others catch up when they are shown.
- Following a file makes its tab read-only until you stop. A filter only hides lines, saving always
  writes the complete text.
- YAML to JSON drops comments, so the result opens in a new tab. YAML with anchors cannot be sorted.
- *Sort Keys* sorts every level, *Sort Level at the Cursor* (also in the context menu) only the keys next to the one
  at the cursor. Both format the whole document.
- Sort formats decide the order of the keys, like the import order of a Java IDE. NabuEdit brings formats for
  Kubernetes, Docker Compose, GitHub Actions, OpenAPI, Helm `Chart.yaml` and `package.json`. They cover deeper
  levels too, for example `name` and `image` first in a container, and keep the order where it matters, such as the
  services of a Compose file.
- Sorting takes the format whose file names fit, otherwise the one that shares the most keys with the document, at
  least two. Each YAML document of a file counts on its own; the status bar names the format. *Sort Keys by …* asks
  for one instead. Places without an order are sorted by name.
- Own formats are YAML files in the folder `sort-orders` of the app's config. *Format → New Sort Format …* starts one
  from a template or from an existing format and explains how it is built; once saved there, it applies. An own format
  with the name of a built-in one replaces it. The settings list all formats and open the folder.
- The arrow beside a ConfigMap or Secret shows its entries. An entry opens as it is, for example an
  `application.yaml` with its colours, and compares with the same entry elsewhere or with a local file.
- The log of a pod opens with its last 5000 lines; the settings change the number. *Follow* shows new lines as they come
  and goes on after a restart of the container. After a crash, *previous run* below the pod shows the log from before. NabuEdit
  keeps the last 200,000 lines of a followed log. *Save As* stores what is there.
- A deployment opens as one log of all its pods, in the order of time. Each entry begins with the end of the pod's name, as in
  `7d9f-x2k4 │ …`, and filtering for it shows one pod. While following, new pods join within about ten seconds.
- An entry is locked until you press *Edit*. *Write to Cluster* shows the difference and asks. If the entry has been
  changed in the cluster meanwhile, nothing is written. *Save* never writes to a cluster. Pods are not restarted, and Helm
  or GitOps may overwrite the change.
- Before each change NabuEdit keeps a backup of the object on your computer. **Secrets in it are not encrypted.**
  *Kubernetes → Cluster Backups …* restores an entry. On quitting the app asks whether to delete the backups.
- A tab with a whole object from Kubernetes shows the data without names, labels and annotations, sorted by key. Values that are
  not text stay Base64. Without a path in the settings, `kubectl` is searched in the `PATH` and the usual folders.
  Several kubeconfig files are separated as in `KUBECONFIG`. The tab cannot be changed or saved back; the
  reload button reads the object again, and *Save As* turns it into a local file.
- The JWT view does not check the signature.
- The hex view overwrites by default; the button or the Insert key switches to inserting. Switching
  between text and hex keeps the content but starts a new undo history.
- Invalid documents are never changed by formatting. The status bar shows line and column.
- JSON with comments is recognised by name, such as `tsconfig.json` or the settings of VS Code, and by comments in
  a `.json` file. Sorting it keeps every comment with its key.
- YAML in the `templates` folder of a chart, or with `{{ … }}` in it, opens as a Helm template. It cannot be formatted
  or sorted, because the placeholders are not YAML.
- *View → Align Columns* lines up the columns of a CSV or TSV file with spaces that are only shown. The text stays
  editable and is copied and saved without them. The first line decides whether commas, semicolons or tabs separate
  the fields; long texts are aligned for their first 20,000 lines.
- The XML formatter does not support a DTD inside the document (`<!DOCTYPE a [...]>`).
- The app stores its settings, the window position and the paths of the last ten opened files. The list can be
  cleared in the menu or switched off in the settings, which deletes it. Temporary files never get onto it. The system WebView keeps its own technical
  files next to them; they hold no document text.

## Installing

Download the installer from the [releases](https://github.com/huber-and/nabuedit/releases).
For Windows, take `x64` for Intel and AMD processors and `arm64` for ARM devices, including Windows in a
virtual machine on a Mac with Apple silicon.

The Windows setup (`…-setup.exe`) asks which file types NabuEdit should open. Where you have picked another
program before, Windows only allows the change in its settings; the setup offers to open them.

NabuEdit can look for a new version at the start. It asks once whether it should; the menu has the check as well.
Updates come from the releases on GitHub, are verified with a signature and installed only when you agree. A new version
is offered in the status bar, or asked about at once when nothing but an empty tab is open.

The builds are not notarised or signed with a certificate, so the system warns on first start:

- **macOS:** try to open the app once, then allow it under *System Settings › Privacy & Security ›
  Open Anyway*.
- **Windows:** in the SmartScreen dialog choose *More info › Run anyway*.

## Development

Requirements: Node.js LTS and Rust (`rustup`), plus

- **macOS:** Xcode Command Line Tools (`xcode-select --install`)
- **Windows:** Visual Studio Build Tools with the C++ workload. WebView2 ships with Windows 10/11.

```bash
npm install
npm run tauri dev      # run the app
npm test               # unit tests
npm run tauri build    # installers for this platform
npm run tauri build -- --target universal-apple-darwin   # macOS, Intel and Apple Silicon
```

`npm run dev` alone serves the page for a normal browser, with a stand-in for the Tauri backend
(`dev/mock-tauri.ts`). That is handy for UI work and never part of a build.

The architecture and the decisions behind it are described at
<https://huber-and.github.io/nabuedit/>. The sources are in `docs`; `npm install && npm run build:local` there builds a
preview in `docs/target/architecture`. A push to `main` publishes changes. The diagrams are rendered by kroki.io.

After changing dependencies, run `npm run licenses` to renew `THIRD-PARTY-NOTICES.txt`. It ships with the app.

To release, push a tag such as `v0.1.0`. GitHub Actions attaches the installers to a draft release.
Publishing the draft offers it to the installed apps. Updates are signed: the private key and its password are the
repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, the public key is in
`src-tauri/tauri.conf.json`. Without the same private key, installed apps accept no further updates.

For a snapshot of any branch, start the *Build* workflow by hand (`gh workflow run build.yml`). Its
installers are attached to the run and no release is created.

## License

[Apache License 2.0](LICENSE). The third-party software in the app is listed in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
