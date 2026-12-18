export default {
  en: {
    "web.unknownAction": 'unknown web action "{action}"; use start, stop, status or open',
    "web.disabled":
      "the web panel is off; turn it on with `ai-agent config set web.enabled true` or set AI_WEB_ENABLED=1",
    "web.lockedOff":
      "the web panel is off and locked by {reason}; remove that variable to turn it on",
    "web.badHost":
      'web.host "{host}" is not a loopback address; the web panel only listens on 127.0.0.0/8, ::1 or localhost',
    "web.alreadyRunning": "web panel is already running at {url}",
    "web.ownedByOther": "another web panel of this project is already running at {url}",
    "web.startBusy": "another start of the web panel did not finish in time",
    "web.started": "web panel started at {url}",
    "web.portShifted": "port {configured} is not available; using port {port}",
    "web.startFailed": "web panel did not start: {reason}",
    "web.startExited": "the panel process exited with code {code}",
    "web.startTimeout": "the panel did not answer within {seconds} s",
    "web.portBusy":
      "port {port} is in use and web.autoPort is off; free the port, pick another with `ai-agent config set web.port <port>` or turn web.autoPort on",
    "web.portRange":
      "no free port from {port} to {last}; free a port or pick another with `ai-agent config set web.port <port>`",
    "web.silentRetry":
      "process {pid} from the runtime file is alive but does not answer; it was not touched",
    "web.staleRemoved": "removed a stale runtime file",
    "web.status.running": "web panel: running",
    "web.status.stopped": "web panel: stopped",
    "web.status.url": "address: {url}",
    "web.status.pid": "process: {pid}",
    "web.status.port": "port: {port}",
    "web.status.portDiffers": "port: {port} (configured: {configured})",
    "web.status.uptime": "uptime: {uptime}",
    "web.status.silent": "web panel: process {pid} is alive but does not answer",
    "web.stopped": "web panel stopped",
    "web.notRunning": "web panel is not running",
    "web.stopRefused": "the panel at {url} refused the stop request",
    "web.stopTimeout": "the panel at {url} did not close its port in time; no process was killed",
    "web.opened": "opened {url} in the default browser",
    "web.openFailed": "could not open the browser ({reason}); open {url} yourself",
  },
  uk: {
    "web.unknownAction": 'невідома дія web "{action}"; використайте start, stop, status або open',
    "web.disabled":
      "вебпанель вимкнена; увімкніть її командою `ai-agent config set web.enabled true` або змінною AI_WEB_ENABLED=1",
    "web.lockedOff":
      "вебпанель вимкнена й заблокована через {reason}; приберіть цю змінну, щоб увімкнути панель",
    "web.badHost":
      'web.host "{host}" не є loopback-адресою; вебпанель слухає лише 127.0.0.0/8, ::1 або localhost',
    "web.alreadyRunning": "вебпанель уже працює за адресою {url}",
    "web.ownedByOther": "інша вебпанель цього проєкту вже працює за адресою {url}",
    "web.startBusy": "інший запуск вебпанелі не завершився вчасно",
    "web.started": "вебпанель запущено за адресою {url}",
    "web.portShifted": "порт {configured} недоступний; використано порт {port}",
    "web.startFailed": "вебпанель не запустилась: {reason}",
    "web.startExited": "процес панелі завершився з кодом {code}",
    "web.startTimeout": "панель не відповіла за {seconds} с",
    "web.portBusy":
      "порт {port} зайнятий, а web.autoPort вимкнено; звільніть порт, оберіть інший командою `ai-agent config set web.port <port>` або увімкніть web.autoPort",
    "web.portRange":
      "немає вільного порту від {port} до {last}; звільніть порт або оберіть інший командою `ai-agent config set web.port <port>`",
    "web.silentRetry": "процес {pid} з файлу runtime працює, але не відповідає; його не чіпали",
    "web.staleRemoved": "видалено застарілий файл runtime",
    "web.status.running": "вебпанель: працює",
    "web.status.stopped": "вебпанель: зупинена",
    "web.status.url": "адреса: {url}",
    "web.status.pid": "процес: {pid}",
    "web.status.port": "порт: {port}",
    "web.status.portDiffers": "порт: {port} (налаштовано: {configured})",
    "web.status.uptime": "час роботи: {uptime}",
    "web.status.silent": "вебпанель: процес {pid} працює, але не відповідає",
    "web.stopped": "вебпанель зупинена",
    "web.notRunning": "вебпанель не запущена",
    "web.stopRefused": "панель за адресою {url} відхилила запит на зупинку",
    "web.stopTimeout":
      "панель за адресою {url} не закрила порт вчасно; жоден процес не завершувався примусово",
    "web.opened": "{url} відкрито в браузері за замовчуванням",
    "web.openFailed": "не вдалося відкрити браузер ({reason}); відкрийте {url} самостійно",
  },
};
