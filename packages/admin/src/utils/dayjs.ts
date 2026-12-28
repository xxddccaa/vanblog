import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

// Enable custom format parsing (e.g. HH:mm / HH:mm:ss) and zh-cn relative time formatting.
dayjs.extend(customParseFormat);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

export default dayjs;
