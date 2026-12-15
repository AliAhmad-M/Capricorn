import { vi } from 'vitest';

vi.stubGlobal('fetch', vi.fn());
vi.stubGlobal('MediaRecorder', vi.fn());
vi.stubGlobal('navigator', {
  mediaDevices: {
    getUserMedia: vi.fn(),
  },
});
vi.stubGlobal(
  'AudioContext',
  vi.fn().mockImplementation(() => ({
    createBufferSource: vi.fn(),
    createBuffer: vi.fn(),
    createAnalyser: vi.fn(),
    createMediaStreamSource: vi.fn(),
    destination: {},
    currentTime: 0,
    resume: vi.fn(),
    state: 'running',
    close: vi.fn(),
  }))
);
vi.stubGlobal('Blob', vi.fn());
vi.stubGlobal('FormData', vi.fn());
vi.stubGlobal('URL', vi.fn());
vi.stubGlobal('URLSearchParams', vi.fn());
vi.stubGlobal('crypto', {
  randomUUID: () => 'test-uuid',
});
vi.stubGlobal('performance', {
  now: () => Date.now(),
});
vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(cb, 16));
vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
vi.stubGlobal('OffscreenCanvas', vi.fn());
vi.stubGlobal(
  'Image',
  vi.fn().mockImplementation(() => ({
    onload: null,
    onerror: null,
    src: '',
  }))
);

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) => `/mock/${name}`),
    isPackaged: false,
    getAppPath: vi.fn(() => '/mock/app'),
  },
  BrowserWindow: vi.fn(),
  ipcMain: {
    handle: vi.fn(),
    on: vi.fn(),
  },
  dialog: {
    showOpenDialog: vi.fn(),
    showMessageBox: vi.fn(),
  },
  screen: {
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
    getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })),
  },
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  globalShortcut: { register: vi.fn(), unregisterAll: vi.fn() },
  session: { defaultSession: { setPermissionRequestHandler: vi.fn() } },
  shell: { trashItem: vi.fn(), openPath: vi.fn() },
  contextBridge: { exposeInMainWorld: vi.fn() },
  ipcRenderer: { invoke: vi.fn(), send: vi.fn(), on: vi.fn() },
}));

vi.mock('child_process', () => ({
  spawn: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  rename: vi.fn(),
  realpath: vi.fn(),
  stat: vi.fn(),
  readdir: vi.fn(),
  access: vi.fn(),
  cp: vi.fn(),
  rm: vi.fn(),
  appendFile: vi.fn(),
}));

vi.mock('os', () => ({
  cpus: vi.fn(() => [{ times: { user: 0, nice: 0, sys: 0, idle: 100, irq: 0 } }]),
  totalmem: vi.fn(() => 16 * 1024 * 1024 * 1024),
  freemem: vi.fn(() => 8 * 1024 * 1024 * 1024),
  homedir: vi.fn(() => '/mock/home'),
  networkInterfaces: vi.fn(() => ({})),
  platform: () => 'win32',
  type: () => 'Windows_NT',
  release: () => '10.0.19045',
  arch: () => 'x64',
}));

vi.mock('path', () => ({
  join: vi.fn((...args: string[]) => args.join('/')),
  resolve: vi.fn((...args: string[]) => args.join('/')),
  dirname: vi.fn((p: string) => p.split('/').slice(0, -1).join('/')),
  basename: vi.fn((p: string) => p.split('/').pop() || ''),
  extname: vi.fn((p: string) => {
    const parts = p.split('.');
    return parts.length > 1 ? '.' + parts.pop() : '';
  }),
  normalize: vi.fn((p: string) => p),
  relative: vi.fn((_from: string, to: string) => to),
  isAbsolute: vi.fn((p: string) => p.startsWith('/')),
  parse: vi.fn((p: string) => ({ root: '/', dir: '/', base: p, ext: '', name: p })),
  sep: '/',
}));

vi.mock('url', () => ({
  pathToFileURL: vi.fn((p: string) => `file://${p}`),
}));

console.error = vi.fn();
console.warn = vi.fn();
console.log = vi.fn();