import { t } from '../core/i18n';
import { createLogFormatter, type LogFormat } from './log-format';
import { element } from '../ui/statusbar';

const SAMPLES = [
  'time="2026-12-17T10:35:39Z" level=warn msg="slow query" duration=2.3s db=shop trace_id=4f2a',
  '{"@timestamp":"2026-12-17T10:35:39.120Z","level":"ERROR","thread_name":"http-1","logger_name":"shop.Order","message":"failed","http":{"status":500},"pid":7}',
  'E1217 10:35:39.980209       1 server.go:42] "Request failed" err="timeout"',
];

/** Explains the pattern and shows what it makes of some lines while the user types. */
export function createLogPreview(form: HTMLFormElement, read: () => LogFormat): HTMLElement {
  const root = element('div', 'log-preview');
  const result = element('pre');
  const update = () => {
    const format = createLogFormatter(read());
    result.textContent = SAMPLES.flatMap((line) => format(line)?.lines ?? [line]).join('\n');
  };
  form.addEventListener('input', update);
  update();
  root.append(
    element('p', 'hint', t(
      '{time}, {level}, {thread}, {logger} und {message} finden die üblichen Namen von selbst. Jedes andere Feld steht unter seinem eigenen Namen, etwa {trace_id} oder {http.status}, und {rest} für alle übrigen. Was fehlt, verschwindet samt Klammern.',
      '{time}, {level}, {thread}, {logger} and {message} find the usual names by themselves. Any other field goes by its own name, such as {trace_id} or {http.status}, and {rest} stands for all others. What is missing disappears, brackets included.',
    )),
    result,
  );
  return root;
}
