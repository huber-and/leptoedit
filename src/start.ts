// Monaco looks up its texts while its modules load, so the translation has to be complete before.
// A plain import in main.ts is not enough: the bundler moves Monaco into chunks that run earlier.
import 'monaco-editor/nls/lang/de';

await import('./main');
