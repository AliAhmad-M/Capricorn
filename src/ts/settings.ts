const getSettingsEl = <T extends HTMLElement = HTMLElement>(selector: string): T =>
  document.querySelector<T>(selector)!;

type LoadedSettings = Awaited<ReturnType<Window['capriSettings']['get']>>;

// Settings elements from HTML
const timeZoneSelect = getSettingsEl<HTMLSelectElement>('#timezone');
const timeZoneId = getSettingsEl('#timezone-id');
const settingsStatus = getSettingsEl('#settings-status');
const userNameInput = getSettingsEl<HTMLInputElement>('#user-name');
const userNameStatus = getSettingsEl('#user-name-status');
const requireStartInput = getSettingsEl<HTMLInputElement>('#require-start');
const requireStartStatus = getSettingsEl('#require-start-status');
const startInMiniInput = getSettingsEl<HTMLInputElement>('#start-in-mini');
const startInMiniStatus = getSettingsEl('#start-in-mini-status');
const groqApiKeyInput = getSettingsEl<HTMLInputElement>('#groq-api-key');
const groqApiKeyStatus = getSettingsEl('#groq-api-key-status');
const groqApiKeySaveButton = getSettingsEl<HTMLButtonElement>('#save-groq-api-key');
const groqApiKeyToggle = getSettingsEl<HTMLButtonElement>('#toggle-groq-api-key');
const groqTextModelList = getSettingsEl('#groq-text-models');
const groqTextModelAddButton = getSettingsEl<HTMLButtonElement>('#add-groq-text-model');
const groqTextModelStatus = getSettingsEl('#groq-text-model-status');
const groqVoiceModelList = getSettingsEl('#groq-voice-models');
const groqVoiceModelAddButton = getSettingsEl<HTMLButtonElement>('#add-groq-voice-model');
const groqVoiceModelStatus = getSettingsEl('#groq-voice-model-status');
const groqTextModelSaveButton = getSettingsEl<HTMLButtonElement>('#save-groq-text-model');
const groqVoiceModelSaveButton = getSettingsEl<HTMLButtonElement>('#save-groq-voice-model');
const braveApiKeyInput = getSettingsEl<HTMLInputElement>('#brave-api-key');
const braveApiKeyStatus = getSettingsEl('#brave-api-key-status');
const braveApiKeySaveButton = getSettingsEl<HTMLButtonElement>('#save-brave-api-key');
const braveApiKeyToggle = getSettingsEl<HTMLButtonElement>('#toggle-brave-api-key');
const fishApiKeyInput = getSettingsEl<HTMLInputElement>('#fish-api-key');
const fishSaveApiKeyButton = getSettingsEl<HTMLButtonElement>('#save-fish-api-key');
const fishApiKeyToggle = getSettingsEl<HTMLButtonElement>('#toggle-fish-api-key');
const fishApiKeyStatus = getSettingsEl('#fish-api-key-status');
const fishTtsModelList = getSettingsEl('#fish-tts-models');
const fishTtsModelAddButton = getSettingsEl<HTMLButtonElement>('#add-fish-tts-model');
const fishTtsModelSaveButton = getSettingsEl<HTMLButtonElement>('#save-fish-tts-model');
const fishTtsModelStatus = getSettingsEl('#fish-tts-model-status');
const fishVoiceIdInput = getSettingsEl<HTMLInputElement>('#fish-voice-id');
const fishSaveVoiceIdButton = getSettingsEl<HTMLButtonElement>('#save-fish-voice-id');
const fishVoiceIdStatus = getSettingsEl('#fish-voice-id-status');
const startDirectoryLabel = getSettingsEl('#start-directory');
const startDirectoryName = getSettingsEl('#start-directory-name');
const startDirectoryStatus = getSettingsEl('#start-directory-status');
const chooseStartButton = getSettingsEl<HTMLButtonElement>('#choose-start-directory');
const resetStartButton = getSettingsEl<HTMLButtonElement>('#reset-start-directory');

if (!timeZoneSelect) {
  // Not on settings page
} else {
  const timeZoneToggle = getSettingsEl<HTMLButtonElement>('#timezone-toggle');
  const timeZoneLabel = getSettingsEl('#timezone-label');
  const timeZoneOptions = getSettingsEl('#timezone-options');
  const timeZoneWrap = getSettingsEl('.settings-select-wrap');

  // Original button text
  const saveButtonLabels = new WeakMap<HTMLButtonElement, string>();
  const saveButtonTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

  // Show that the field has been saved
  function showSaved(button: HTMLButtonElement): void {
    if (!saveButtonLabels.has(button)) {
      saveButtonLabels.set(button, (button.textContent ?? '').trim());
    }

    clearTimeout(saveButtonTimers.get(button));
    button.textContent = 'Saved';
    saveButtonTimers.set(
      button,
      setTimeout(() => {
        button.textContent = saveButtonLabels.get(button) || 'Save';
        saveButtonTimers.delete(button);
      }, 1000)
    );
  }

  // Add one editable model row
  function appendModelInput(container: HTMLElement, model = ''): void {
    const row = document.createElement('div');
    const priority = document.createElement('span');
    const input = document.createElement('input');
    const removeButton = document.createElement('button');

    row.className = 'settings-model-row';

    priority.className = 'settings-model-priority';

    input.className = 'settings-text-input settings-model-input';
    input.type = 'text';
    input.maxLength = 200;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'Enter model ID';
    input.value = model;
    input.dataset['modelInput'] = 'true';

    removeButton.className = 'settings-path-remove settings-model-remove';
    removeButton.type = 'button';
    removeButton.textContent = 'Remove';
    removeButton.dataset['removeModel'] = 'true';

    row.append(priority, input, removeButton);
    container.appendChild(row);
  }

  // Refresh row numbering
  function updateModelEditor(container: HTMLElement, addButton: HTMLButtonElement): void {
    const rows = [...container.querySelectorAll('.settings-model-row')];
    const label = container.dataset['modelLabel'] || 'Model';

    rows.forEach((row, index) => {
      const priority = row.querySelector<HTMLElement>('.settings-model-priority')!;
      const input = row.querySelector<HTMLInputElement>('[data-model-input]')!;
      const removeButton = row.querySelector<HTMLButtonElement>('[data-remove-model]')!;

      priority.textContent = `${index + 1}.`;
      input.setAttribute('aria-label', `${label} model ${index + 1}`);

      removeButton.hidden = rows.length === 1;
      removeButton.setAttribute('aria-label', `Remove ${label.toLowerCase()} model ${index + 1}`);
    });

    addButton.disabled = rows.length >= 3;
  }

  // Render the saved model list
  function renderModelInputs(
    container: HTMLElement,
    models: unknown,
    addButton: HTMLButtonElement
  ): void {
    const values = Array.isArray(models)
      ? models.filter((model): model is string => typeof model === 'string').slice(0, 3)
      : [];

    container.replaceChildren();

    for (const model of values.length ? values : ['']) {
      appendModelInput(container, model);
    }

    updateModelEditor(container, addButton);
  }

  function getModelValues(container: HTMLElement): string[] {
    return [...container.querySelectorAll<HTMLInputElement>('[data-model-input]')]
      .map(input => input.value.trim())
      .filter(Boolean);
  }

  // Insert a new empty model row
  function addModelInput(container: HTMLElement, addButton: HTMLButtonElement): void {
    const count = container.querySelectorAll('[data-model-input]').length;

    if (count >= 3) return;

    appendModelInput(container);
    updateModelEditor(container, addButton);

    const inputs = container.querySelectorAll<HTMLInputElement>('[data-model-input]');
    inputs[inputs.length - 1]?.focus();
  }

  function attachModelEditor(container: HTMLElement, addButton: HTMLButtonElement): void {
    addButton.addEventListener('click', () => {
      addModelInput(container, addButton);
    });

    container.addEventListener('click', event => {
      const removeButton = (event.target as HTMLElement).closest<HTMLButtonElement>(
        '[data-remove-model]'
      );

      if (!removeButton) return;

      const rows = container.querySelectorAll('.settings-model-row');

      if (rows.length <= 1) return;

      removeButton.closest('.settings-model-row')?.remove();
      updateModelEditor(container, addButton);
    });
  }

  // Folder and executable settings
  interface DirectorySetting {
    key: 'gamePaths' | 'softwarePaths';
    category: 'game' | 'software';
    nicknamesKey: 'gameExecutableNicknames' | 'softwareExecutableNicknames';
    label: string;
    emptyTitle: string;
    emptyDescription: string;
    pickerPrompt: string;
    selectMethod: 'selectGamePaths' | 'selectSoftwarePaths';
    saveMethod: 'setGamePaths' | 'setSoftwarePaths';
    list: HTMLElement;
    button: HTMLButtonElement;
    executableButton: HTMLButtonElement;
    status: HTMLElement;
    paths: string[];
    nicknames: Record<string, string>;
  }

  const directoryDefinitions: DirectorySetting[] = [
    {
      key: 'gamePaths',
      category: 'game',
      nicknamesKey: 'gameExecutableNicknames',
      label: 'game paths',
      emptyTitle: 'No libraries added',
      emptyDescription: 'Add folders or specific game executables for Capri to find.',
      pickerPrompt: 'Select game library folders...',
      selectMethod: 'selectGamePaths',
      saveMethod: 'setGamePaths',
      list: getSettingsEl('#game-paths-list'),
      button: getSettingsEl<HTMLButtonElement>('#add-game-paths'),
      executableButton: getSettingsEl<HTMLButtonElement>('#add-game-executables'),
      status: getSettingsEl('#game-paths-status'),
      paths: [],
      nicknames: {},
    },
    {
      key: 'softwarePaths',
      category: 'software',
      nicknamesKey: 'softwareExecutableNicknames',
      label: 'software paths',
      emptyTitle: 'No software folders added',
      emptyDescription: 'Add folders or specific application executables Capri can launch.',
      pickerPrompt: 'Select software folders...',
      selectMethod: 'selectSoftwarePaths',
      saveMethod: 'setSoftwarePaths',
      list: getSettingsEl('#software-paths-list'),
      button: getSettingsEl<HTMLButtonElement>('#add-software-paths'),
      executableButton: getSettingsEl<HTMLButtonElement>('#add-software-executables'),
      status: getSettingsEl('#software-paths-status'),
      paths: [],
      nicknames: {},
    },
  ];

  // The elements may be missing from the HTML at runtime
  const directorySettings = directoryDefinitions.filter(directory => directory.list);

  // Disable all elements initially until settings load
  timeZoneSelect.disabled = true;
  for (const directory of directorySettings) {
    directory.paths = [];
    directory.nicknames = {};
    if (directory.button) directory.button.disabled = true;
    if (directory.executableButton) directory.executableButton.disabled = true;
  }
  if (userNameInput) userNameInput.disabled = true;
  if (requireStartInput) requireStartInput.disabled = true;
  if (startInMiniInput) startInMiniInput.disabled = true;
  for (const element of [
    groqApiKeyInput,
    groqTextModelAddButton,
    groqVoiceModelAddButton,
    groqApiKeySaveButton,
    groqTextModelSaveButton,
    groqVoiceModelSaveButton,
    groqApiKeyToggle,
    braveApiKeyInput,
    braveApiKeySaveButton,
    braveApiKeyToggle,
    fishApiKeyInput,
    fishApiKeyToggle,
    fishSaveApiKeyButton,
    fishTtsModelAddButton,
    fishTtsModelSaveButton,
    fishVoiceIdInput,
    fishSaveVoiceIdButton,
    chooseStartButton,
    resetStartButton,
  ]) {
    if (element) element.disabled = true;
  }

  let savedTimeZone: string | null = null;
  let savedUserName = '';
  let savedRequireStart = false;
  let savedStartInMini = false;
  let savedGroqApiKey = '';
  let savedFishApiKey = '';
  let savedFishVoiceId = '';
  let savedBraveApiKey = '';
  let savedGroqTextModels: string[] = [];
  let savedGroqVoiceModels: string[] = [];
  let savedFishTtsModels: string[] = [];
  let savedStartDirectory = '';
  let defaultStartDirectory = '';

  // Get the current UTC offset for a timezone
  function getOffsetMinutes(timeZone: string): number {
    const offset =
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        timeZoneName: 'shortOffset',
      })
        .formatToParts(new Date())
        .find(part => part.type === 'timeZoneName')?.value || 'GMT';

    const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(offset);

    if (!match) {
      throw new Error(`Unsupported timezone offset: ${offset}`);
    }

    if (!match[1]) return 0;

    const minutes = Number(match[2]) * 60 + Number(match[3] || 0);
    return match[1] === '+' ? minutes : -minutes;
  }

  // Format a numeric offset as a readable GMT label
  function formatOffset(offset: number): string {
    const sign = offset < 0 ? '-' : '+';
    const absolute = Math.abs(offset);
    const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
    const minutes = String(absolute % 60).padStart(2, '0');

    return `GMT${sign}${hours}:${minutes}`;
  }

  // Build timezone options
  const zonesByOffset = new Map<number, string[]>();
  const timeZones = [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC'])];

  for (const timeZone of timeZones) {
    const offset = getOffsetMinutes(timeZone);
    const zones = zonesByOffset.get(offset) || [];

    zones.push(timeZone);
    zonesByOffset.set(offset, zones);
  }

  const optionsByOffset = new Map<number, HTMLOptionElement>();

  for (const [offset, zones] of [...zonesByOffset.entries()].sort((a, b) => b[0] - a[0])) {
    // Prefer Karachi, UTC, and Asian timezones when offsets match.
    zones.sort((a, b) => {
      const priority = (zone: string) =>
        zone === 'Asia/Karachi' || (offset === 0 && zone === 'UTC')
          ? 0
          : zone.startsWith('Asia/')
            ? 1
            : 2;

      return priority(a) - priority(b) || a.localeCompare(b);
    });

    const option = document.createElement('option');
    option.value = zones[0]!;
    option.textContent = formatOffset(offset);

    timeZoneSelect.appendChild(option);
    optionsByOffset.set(offset, option);
  }

  // Bind a timezone string to its offset option in the select element
  function selectTimeZoneOption(timeZone: string): void {
    const offset = getOffsetMinutes(timeZone);
    let option = optionsByOffset.get(offset);

    if (!option) {
      option = document.createElement('option');
      option.value = timeZone;
      option.textContent = formatOffset(offset);

      timeZoneSelect.appendChild(option);
      optionsByOffset.set(offset, option);
    }

    option.value = timeZone;
    timeZoneSelect.value = timeZone;
  }

  // Show the current IANA timezone id
  function showTimeZoneId(timeZone: string): void {
    timeZoneId.textContent = `IANA timezone: ${timeZone}`;
  }

  // Close the timezone dropdown
  function closeOptions(returnFocus = false): void {
    timeZoneOptions.hidden = true;
    timeZoneToggle.setAttribute('aria-expanded', 'false');

    if (returnFocus) timeZoneToggle.focus();
  }

  // Focus a timezone option
  function focusOption(index: number): void {
    const options = [...timeZoneOptions.querySelectorAll<HTMLElement>('[role="option"]')];

    if (!options.length) return;

    const boundedIndex = Math.max(0, Math.min(index, options.length - 1));

    options[boundedIndex]!.focus();
    options[boundedIndex]!.scrollIntoView({ block: 'nearest' });
  }

  function openOptions(index = timeZoneSelect.selectedIndex): void {
    timeZoneOptions.hidden = false;
    timeZoneToggle.setAttribute('aria-expanded', 'true');

    focusOption(index);
  }

  // Rebuild the custom timezone dropdown
  function renderOptions(): void {
    timeZoneOptions.replaceChildren();

    for (const option of timeZoneSelect.options) {
      const item = document.createElement('button');

      item.className = 'settings-select-option';
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.value === timeZoneSelect.value));
      item.textContent = option.textContent;
      item.dataset['timeZone'] = option.value;

      timeZoneOptions.appendChild(item);
    }

    const selected = timeZoneSelect.options[timeZoneSelect.selectedIndex];

    if (selected) {
      timeZoneLabel.textContent = selected.textContent;
    }
  }

  // Save a selected timezone
  async function chooseTimeZone(timeZone: string): Promise<void> {
    const previousTimeZone = savedTimeZone;

    selectTimeZoneOption(timeZone);
    renderOptions();
    closeOptions();

    timeZoneToggle.disabled = true;

    try {
      await window.capriSettings.setTimeZone(timeZone);

      savedTimeZone = timeZone;
      showTimeZoneId(timeZone);
      settingsStatus.textContent = 'Saved';
    } catch (error) {
      if (previousTimeZone) {
        selectTimeZoneOption(previousTimeZone);
      } else {
        timeZoneSelect.value = '';
      }
      renderOptions();

      settingsStatus.textContent = `Couldn't save timezone: ${(error as Error).message}`;
    } finally {
      timeZoneToggle.disabled = false;
      timeZoneToggle.focus();
    }
  }

  // Deduplicate path entries and strip empty
  function normalizePaths(paths: unknown): string[] {
    const result: string[] = [];
    const seen = new Set<string>();

    for (const entry of Array.isArray(paths) ? paths : []) {
      if (typeof entry !== 'string' || !entry.trim()) continue;

      const directoryPath = entry.trim();
      const key = directoryPath.replace(/[\\/]+$/, '').toLowerCase() || directoryPath.toLowerCase();

      if (seen.has(key)) continue;

      seen.add(key);
      result.push(directoryPath);
    }

    return result;
  }

  // Match an executable path directly or as a child of a configured folder
  function isConfiguredExecutable(configuredPaths: string[], executablePath: string): boolean {
    const lowerExe = executablePath.replace(/[\\/]+$/, '').toLowerCase();

    return configuredPaths.some(configuredPath => {
      const lowerCfg = configuredPath.replace(/[\\/]+$/, '').toLowerCase();
      return (
        lowerExe === lowerCfg ||
        lowerExe.startsWith(`${lowerCfg}\\`) ||
        lowerExe.startsWith(`${lowerCfg}/`)
      );
    });
  }

  // Look up a nickname case-insensitively across canonicalized Windows paths
  function getExecutableNickname(
    nicknames: Record<string, string>,
    executablePath: string
  ): string {
    if (nicknames[executablePath]) return nicknames[executablePath]!;
    const target = executablePath.toLowerCase();
    const match = Object.entries(nicknames).find(([key]) => key.toLowerCase() === target);
    return match ? match[1] : '';
  }

  function createFolderIcon(): SVGSVGElement {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');

    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    icon.classList.add('settings-folder-icon');
    path.setAttribute(
      'd',
      'M3.5 6.5h6l2 2H20a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 .5-1Z'
    );
    icon.appendChild(path);

    return icon;
  }

  // Draw the current list of app paths
  function renderDirectoryPaths(directory: DirectorySetting): void {
    directory.list.replaceChildren();

    if (directory.paths.length === 0) {
      const empty = document.createElement('li');
      const emptyIcon = createFolderIcon();
      const copy = document.createElement('div');
      const title = document.createElement('strong');
      const description = document.createElement('span');

      empty.className = 'settings-path-empty';
      emptyIcon.classList.add('settings-empty-icon');
      title.textContent = directory.emptyTitle;
      description.textContent = directory.emptyDescription;
      copy.className = 'settings-empty-copy';
      copy.append(title, description);
      empty.append(emptyIcon, copy);

      directory.list.appendChild(empty);
      return;
    }

    for (const directoryPath of directory.paths) {
      const item = document.createElement('li');
      const details = document.createElement('div');
      const name = document.createElement('strong');
      const label = document.createElement('span');
      const isExecutable = directoryPath.toLowerCase().endsWith('.exe');

      item.className = 'settings-path-item';
      name.className = 'settings-path-name';
      name.textContent = directoryPath.split(/[\\/]/).filter(Boolean).pop() || directoryPath;
      label.className = 'settings-path-label';
      label.textContent = directoryPath;
      label.title = directoryPath;
      details.className = 'settings-path-details';
      details.appendChild(name);

      if (isExecutable) {
        item.classList.add('settings-path-item-executable');
        const pathRow = document.createElement('div');
        const nickname = document.createElement('input');

        pathRow.className = 'settings-executable-path';
        pathRow.append(createFolderIcon(), label);
        nickname.className = 'settings-executable-nickname';
        nickname.type = 'text';
        nickname.maxLength = 60;
        nickname.value = getExecutableNickname(directory.nicknames, directoryPath);
        nickname.placeholder = 'Nickname';
        nickname.setAttribute('aria-label', `Custom nickname for ${name.textContent}`);
        nickname.dataset['executablePath'] = directoryPath;
        details.append(pathRow, nickname);
      } else {
        details.appendChild(label);
      }

      const removeButton = document.createElement('button');
      removeButton.className = 'settings-path-remove';
      removeButton.type = 'button';
      removeButton.textContent = 'Remove';
      removeButton.dataset['directoryPath'] = directoryPath;
      removeButton.setAttribute('aria-label', `Remove ${directoryPath}`);

      if (isExecutable) {
        item.append(details, removeButton);
      } else {
        item.append(createFolderIcon(), details, removeButton);
      }
      directory.list.appendChild(item);
    }
  }

  // Save directories and rollback the UI if validation fails
  async function saveDirectoryPaths(directory: DirectorySetting, paths: unknown): Promise<void> {
    const previousPaths = [...directory.paths];
    const previousNicknames = { ...directory.nicknames };
    const nextPaths = normalizePaths(paths);

    if (!window.capriSettings?.[directory.saveMethod]) {
      directory.status.textContent = 'Folder settings are unavailable.';
      return;
    }

    directory.nicknames = Object.fromEntries(
      Object.entries(directory.nicknames).filter(([executablePath]) =>
        isConfiguredExecutable(nextPaths, executablePath)
      )
    );

    if (directory.button) directory.button.disabled = true;
    if (directory.executableButton) directory.executableButton.disabled = true;

    directory.paths = nextPaths;
    renderDirectoryPaths(directory);

    try {
      const result = await window.capriSettings[directory.saveMethod](nextPaths);

      directory.paths = normalizePaths(Array.isArray(result) ? result : nextPaths);

      renderDirectoryPaths(directory);
      directory.status.textContent = 'Saved';
    } catch (error) {
      directory.paths = previousPaths;
      directory.nicknames = previousNicknames;
      renderDirectoryPaths(directory);

      directory.status.textContent = `Couldn't save ${directory.label}: ${(error as Error).message}`;
    } finally {
      if (directory.button) directory.button.disabled = false;
      if (directory.executableButton) directory.executableButton.disabled = false;
    }
  }

  // Save a nickname for an executable
  async function saveExecutableNickname(
    directory: DirectorySetting,
    input: HTMLInputElement
  ): Promise<void> {
    if (!window.capriSettings?.setExecutableNickname) {
      directory.status.textContent = 'Executable nicknames are unavailable.';
      return;
    }

    const executablePath = input.dataset['executablePath'] || '';
    const previousNickname = getExecutableNickname(directory.nicknames, executablePath);
    const nickname = input.value.trim();
    if (nickname === previousNickname) {
      input.value = previousNickname;
      return;
    }

    input.disabled = true;
    directory.status.textContent = 'Saving nickname...';

    try {
      const settings = await window.capriSettings.setExecutableNickname(
        directory.category,
        executablePath,
        nickname
      );
      directory.nicknames = settings[directory.nicknamesKey] || {};
      input.value = getExecutableNickname(directory.nicknames, executablePath);
      directory.status.textContent = 'Nickname saved';
    } catch (error) {
      input.value = previousNickname;
      directory.status.textContent = `Couldn't save executable nickname: ${(error as Error).message}`;
    } finally {
      input.disabled = false;
    }
  }

  // Save the user's preferred name
  async function saveUserName(): Promise<void> {
    if (!userNameInput || !window.capriSettings?.setUserName) return;

    const userName = userNameInput.value.trim();
    if (userName === savedUserName) return;

    userNameInput.disabled = true;
    try {
      const settings = await window.capriSettings.setUserName(userName);
      savedUserName = settings.userName || '';
      userNameInput.value = savedUserName;
      userNameStatus.textContent = 'Saved';
    } catch (error) {
      userNameInput.value = savedUserName;
      userNameStatus.textContent = `Couldn't save name: ${(error as Error).message}`;
    } finally {
      userNameInput.disabled = false;
    }
  }

  // Save the "require input to start" flag
  async function saveRequireStart(): Promise<void> {
    if (!requireStartInput) return;
    if (!window.capriSettings?.setRequireStart) {
      requireStartInput.checked = savedRequireStart;
      requireStartStatus.textContent = 'Startup setting is unavailable.';
      return;
    }

    requireStartInput.disabled = true;
    try {
      const settings = await window.capriSettings.setRequireStart(requireStartInput.checked);
      savedRequireStart = settings.requireStart === true;
      requireStartInput.checked = savedRequireStart;
      requireStartStatus.textContent = '';
    } catch (error) {
      requireStartInput.checked = savedRequireStart;
      requireStartStatus.textContent = `Couldn't save startup setting: ${(error as Error).message}`;
    } finally {
      requireStartInput.disabled = false;
    }
  }

  // Save the "start app in mini view" flag
  async function saveStartInMini(): Promise<void> {
    if (!startInMiniInput) return;
    if (!window.capriSettings?.setStartInMini) {
      startInMiniInput.checked = savedStartInMini;
      startInMiniStatus.textContent = 'Start in mini view setting is unavailable.';
      return;
    }

    startInMiniInput.disabled = true;
    try {
      const settings = await window.capriSettings.setStartInMini(startInMiniInput.checked);
      savedStartInMini = settings.startInMini === true;
      startInMiniInput.checked = savedStartInMini;
      startInMiniStatus.textContent = '';
    } catch (error) {
      startInMiniInput.checked = savedStartInMini;
      startInMiniStatus.textContent = `Couldn't save start in mini view setting: ${(error as Error).message}`;
    } finally {
      startInMiniInput.disabled = false;
    }
  }

  // Store the Groq API key and clear the warmup cache
  async function saveGroqApiKey(): Promise<void> {
    if (!window.capriSettings?.setGroqApiKey) return;

    const apiKey = groqApiKeyInput.value.trim();
    if (apiKey === savedGroqApiKey) {
      showSaved(groqApiKeySaveButton);
      return;
    }

    groqApiKeySaveButton.disabled = true;
    try {
      await window.capriSettings.setGroqApiKey(apiKey);
      savedGroqApiKey = apiKey;
      groqApiKeyInput.value = savedGroqApiKey;
      groqApiKeyStatus.textContent = '';
      showSaved(groqApiKeySaveButton);
    } catch (error) {
      groqApiKeyStatus.textContent = `Couldn't save API key: ${(error as Error).message}`;
    } finally {
      groqApiKeySaveButton.disabled = groqApiKeyInput.value.trim() === savedGroqApiKey;
    }
  }

  // Persist the key before marking it as saved in the UI.
  async function saveFishApiKey(): Promise<void> {
    if (!window.capriSettings?.setFishApiKey) {
      fishApiKeyStatus.textContent = 'Fish Audio settings are unavailable.';
      return;
    }

    const apiKey = fishApiKeyInput.value.trim();

    if (apiKey === savedFishApiKey) {
      showSaved(fishSaveApiKeyButton);
      return;
    }

    fishSaveApiKeyButton.disabled = true;

    try {
      await window.capriSettings.setFishApiKey(apiKey);
      savedFishApiKey = apiKey;
      fishApiKeyInput.value = savedFishApiKey;

      fishApiKeyStatus.textContent = '';
      showSaved(fishSaveApiKeyButton);
    } catch (error) {
      fishApiKeyStatus.textContent = `Couldn't save Fish Audio API key: ${(error as Error).message}`;
    } finally {
      fishSaveApiKeyButton.disabled = fishApiKeyInput.value.trim() === savedFishApiKey;
    }
  }

  // Save the Fish TTS voice preset
  async function saveFishVoiceId(): Promise<void> {
    if (!window.capriSettings?.setFishVoiceId) {
      fishVoiceIdStatus.textContent = 'Fish Audio settings are unavailable.';
      return;
    }

    const voiceId = fishVoiceIdInput.value.trim();

    if (voiceId === savedFishVoiceId) {
      showSaved(fishSaveVoiceIdButton);
      return;
    }

    fishSaveVoiceIdButton.disabled = true;

    try {
      const settings = await window.capriSettings.setFishVoiceId(voiceId);

      savedFishVoiceId = settings.fishVoiceId || '';
      fishVoiceIdInput.value = savedFishVoiceId;

      fishVoiceIdStatus.textContent = savedFishVoiceId ? '' : "Using Capri's default voice.";

      showSaved(fishSaveVoiceIdButton);
    } catch (error) {
      fishVoiceIdStatus.textContent = `Couldn't save Fish Audio voice ID: ${(error as Error).message}`;
    } finally {
      fishSaveVoiceIdButton.disabled = fishVoiceIdInput.value.trim() === savedFishVoiceId;
    }
  }

  async function saveBraveApiKey(): Promise<void> {
    if (!window.capriSettings?.setBraveApiKey) {
      braveApiKeyStatus.textContent = 'Brave API key settings are unavailable.';
      return;
    }

    const apiKey = braveApiKeyInput.value.trim();
    if (apiKey === savedBraveApiKey) {
      showSaved(braveApiKeySaveButton);
      return;
    }

    braveApiKeySaveButton.disabled = true;
    try {
      await window.capriSettings.setBraveApiKey(apiKey);
      savedBraveApiKey = apiKey;
      braveApiKeyInput.value = savedBraveApiKey;
      braveApiKeyStatus.textContent = '';
      showSaved(braveApiKeySaveButton);
    } catch (error) {
      braveApiKeyStatus.textContent = `Couldn't save Brave API key: ${(error as Error).message}`;
    } finally {
      braveApiKeySaveButton.disabled = braveApiKeyInput.value.trim() === savedBraveApiKey;
    }
  }

  const MODEL_SETTING_KEYS = {
    setGroqTextModels: 'groqTextModels',
    setGroqVoiceModels: 'groqVoiceModels',
    setFishTtsModels: 'fishTtsModels',
  } as const;

  // Save a list of model IDs
  async function saveGroqModels(
    container: HTMLElement,
    statusElement: HTMLElement,
    button: HTMLButtonElement,
    addButton: HTMLButtonElement,
    settingMethod: keyof typeof MODEL_SETTING_KEYS,
    getSavedModels: () => string[],
    setSavedModels: (models: string[]) => void,
    label: string
  ): Promise<void> {
    if (!window.capriSettings?.[settingMethod]) return;

    const models = getModelValues(container);
    const previousModels = [...getSavedModels()];

    if (models.length > 3) {
      statusElement.textContent = 'You can configure a maximum of 3 models.';
      return;
    }

    if (
      models.length === previousModels.length &&
      models.every((model, index) => model === previousModels[index])
    ) {
      statusElement.textContent = '';
      showSaved(button);
      return;
    }

    button.disabled = true;
    addButton.disabled = true;

    container.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button').forEach(element => {
      element.disabled = true;
    });

    try {
      const settings = (await window.capriSettings[settingMethod](models)) as unknown as Record<
        string,
        unknown
      >;

      const value = settings[MODEL_SETTING_KEYS[settingMethod]];
      const savedModels = Array.isArray(value) ? (value as string[]) : models;
      setSavedModels(savedModels);

      renderModelInputs(container, savedModels, addButton);

      statusElement.textContent = '';
      showSaved(button);
    } catch (error) {
      renderModelInputs(container, previousModels, addButton);

      statusElement.textContent = `Couldn't save ${label.toLowerCase()}: ${(error as Error).message}`;
    } finally {
      button.disabled = false;
      updateModelEditor(container, addButton);
    }
  }

  // Open the picker and add chosen path
  async function addDirectoryPaths(
    directory: DirectorySetting,
    button: HTMLButtonElement,
    selectMethod: 'selectGamePaths' | 'selectSoftwarePaths' | 'selectExecutables',
    prompt: string
  ): Promise<void> {
    if (!window.capriSettings?.[selectMethod]) {
      directory.status.textContent = 'Path selection is unavailable.';
      return;
    }

    button.disabled = true;
    directory.status.textContent = prompt;

    try {
      const selectedPaths = await window.capriSettings[selectMethod]();

      // Cancelled dialogs
      if (!Array.isArray(selectedPaths) || selectedPaths.length === 0) {
        directory.status.textContent = '';
        return;
      }

      await saveDirectoryPaths(directory, [...directory.paths, ...selectedPaths]);
    } catch (error) {
      directory.status.textContent = `Couldn't select ${directory.label}: ${(error as Error).message}`;
    } finally {
      button.disabled = false;
    }
  }

  // Show the currently selected startup directory
  function renderStartDirectory(): void {
    if (!startDirectoryLabel || !startDirectoryName) return;

    const directoryPath = savedStartDirectory || defaultStartDirectory;

    startDirectoryName.textContent = directoryPath
      ? directoryPath.split(/[\\/]/).filter(Boolean).pop() || directoryPath
      : 'Default folder';

    startDirectoryLabel.textContent = directoryPath || 'Your Windows user folder';

    startDirectoryLabel.title = directoryPath || 'Your Windows user folder';

    chooseStartButton.disabled = false;
    resetStartButton.disabled = !savedStartDirectory;
  }

  // Save the new startup directory
  async function saveStartDirectory(directory: string): Promise<void> {
    if (!window.capriSettings?.setStartDirectory) {
      startDirectoryStatus.textContent = 'Start folder setting is unavailable.';
      return;
    }

    chooseStartButton.disabled = true;
    resetStartButton.disabled = true;

    try {
      const result = await window.capriSettings.setStartDirectory(directory);
      savedStartDirectory = result.startDirectory || '';
      startDirectoryStatus.textContent = 'Saved';
    } catch (error) {
      startDirectoryStatus.textContent = "Couldn't save start folder: " + (error as Error).message;
    } finally {
      renderStartDirectory();
    }
  }

  // Normalize legacy single-model settings into a list
  function toModelList(value: string[] | string | undefined): string[] {
    if (Array.isArray(value)) return value;
    return typeof value === 'string' && value.trim() ? [value.trim()] : [];
  }

  // Load the saved timezone and folder settings
  async function loadSettings(): Promise<void> {
    let settings: LoadedSettings;

    try {
      settings = await window.capriSettings.get();
    } catch (error) {
      settingsStatus.textContent = `Couldn't load settings: ${(error as Error).message}`;
      if (requireStartStatus) {
        requireStartStatus.textContent = `Couldn't load startup setting: ${(error as Error).message}`;
      }
      if (startInMiniStatus) {
        startInMiniStatus.textContent = `Couldn't load start in mini view setting: ${(error as Error).message}`;
      }
      for (const directory of directorySettings) {
        directory.status.textContent = `Couldn't load ${directory.label} settings.`;
      }
      return;
    }

    savedUserName = typeof settings['userName'] === 'string' ? settings['userName'] : '';
    if (userNameInput) {
      userNameInput.value = savedUserName;
      userNameInput.disabled = false;
    }

    savedRequireStart = settings['requireStart'] === true;
    if (requireStartInput) {
      requireStartInput.checked = savedRequireStart;
      requireStartInput.disabled = false;
    }

    savedStartInMini = settings['startInMini'] === true;
    if (startInMiniInput) {
      startInMiniInput.checked = savedStartInMini;
      startInMiniInput.disabled = false;
    }

    savedGroqApiKey = typeof settings['groqApiKey'] === 'string' ? settings['groqApiKey'] : '';
    if (groqApiKeyInput) {
      groqApiKeyInput.value = savedGroqApiKey;
      groqApiKeyInput.disabled = false;
    }
    if (groqApiKeySaveButton) groqApiKeySaveButton.disabled = true;
    if (groqApiKeyToggle) groqApiKeyToggle.disabled = false;
    groqApiKeyStatus.textContent = '';

    savedFishApiKey = typeof settings['fishApiKey'] === 'string' ? settings['fishApiKey'] : '';

    if (fishApiKeyInput) {
      fishApiKeyInput.value = savedFishApiKey;
      fishApiKeyInput.disabled = false;
    }
    if (fishApiKeyToggle) {
      fishApiKeyToggle.disabled = false;
    }
    if (fishSaveApiKeyButton) {
      fishSaveApiKeyButton.disabled = true;
    }

    savedFishVoiceId = typeof settings['fishVoiceId'] === 'string' ? settings['fishVoiceId'] : '';

    if (fishVoiceIdInput) {
      fishVoiceIdInput.value = savedFishVoiceId;
      fishVoiceIdInput.disabled = false;
    }

    if (fishSaveVoiceIdButton) {
      fishSaveVoiceIdButton.disabled = true;
    }

    fishApiKeyStatus.textContent = '';
    fishVoiceIdStatus.textContent = '';

    savedBraveApiKey = typeof settings['braveApiKey'] === 'string' ? settings['braveApiKey'] : '';
    if (braveApiKeyInput) {
      braveApiKeyInput.value = savedBraveApiKey;
      braveApiKeyInput.disabled = false;
    }
    if (braveApiKeySaveButton) braveApiKeySaveButton.disabled = true;
    if (braveApiKeyToggle) braveApiKeyToggle.disabled = false;
    braveApiKeyStatus.textContent = '';

    savedGroqTextModels = toModelList(
      settings.groqTextModels ?? settings.groqTextModel ?? settings['groqModel']
    );
    renderModelInputs(groqTextModelList, savedGroqTextModels, groqTextModelAddButton);
    if (groqTextModelSaveButton) groqTextModelSaveButton.disabled = false;

    savedGroqVoiceModels = toModelList(settings.groqVoiceModels ?? settings.groqVoiceModel);
    renderModelInputs(groqVoiceModelList, savedGroqVoiceModels, groqVoiceModelAddButton);
    if (groqVoiceModelSaveButton) groqVoiceModelSaveButton.disabled = false;

    savedFishTtsModels = Array.isArray(settings.fishTtsModels) ? settings.fishTtsModels : [];
    renderModelInputs(fishTtsModelList, savedFishTtsModels, fishTtsModelAddButton);
    if (fishTtsModelSaveButton) fishTtsModelSaveButton.disabled = false;

    defaultStartDirectory =
      typeof settings.defaultStartDirectory === 'string' ? settings.defaultStartDirectory : '';

    savedStartDirectory =
      typeof settings['startDirectory'] === 'string' ? settings['startDirectory'] : '';

    renderStartDirectory();

    try {
      const timeZone = (settings['timeZone'] as string) || 'Asia/Karachi';
      selectTimeZoneOption(timeZone);
      savedTimeZone = timeZone;

      renderOptions();
      showTimeZoneId(timeZone);

      timeZoneToggle.disabled = false;
    } catch (error) {
      settingsStatus.textContent = `Couldn't load timezone: ${(error as Error).message}`;
      timeZoneToggle.disabled = true;
    }

    for (const directory of directorySettings) {
      directory.paths = normalizePaths(settings[directory.key]);
      directory.nicknames = (settings[directory.nicknamesKey] as Record<string, string>) || {};
      renderDirectoryPaths(directory);
      if (directory.button) directory.button.disabled = false;
      if (directory.executableButton) directory.executableButton.disabled = false;
    }
  }

  // Update username on change and clear stale status while typing
  userNameInput?.addEventListener('input', () => {
    userNameStatus.textContent = '';
  });
  userNameInput?.addEventListener('change', saveUserName);

  // Update require start input flag on change
  requireStartInput?.addEventListener('change', saveRequireStart);

  // Update start in mini view flag on change
  startInMiniInput?.addEventListener('change', saveStartInMini);

  // Groq API key input
  groqApiKeyInput?.addEventListener('input', () => {
    groqApiKeySaveButton.disabled = groqApiKeyInput.value.trim() === savedGroqApiKey;
    groqApiKeyStatus.textContent = '';
  });

  // Update API key on button press
  groqApiKeySaveButton?.addEventListener('click', () => saveGroqApiKey());

  // Update the Groq text models on button press
  attachModelEditor(groqTextModelList, groqTextModelAddButton);
  groqTextModelSaveButton?.addEventListener('click', () =>
    saveGroqModels(
      groqTextModelList,
      groqTextModelStatus,
      groqTextModelSaveButton,
      groqTextModelAddButton,
      'setGroqTextModels',
      () => savedGroqTextModels,
      models => {
        savedGroqTextModels = models;
      },
      'Text models'
    )
  );

  // Update the Groq voice models on button press
  attachModelEditor(groqVoiceModelList, groqVoiceModelAddButton);
  groqVoiceModelSaveButton?.addEventListener('click', () =>
    saveGroqModels(
      groqVoiceModelList,
      groqVoiceModelStatus,
      groqVoiceModelSaveButton,
      groqVoiceModelAddButton,
      'setGroqVoiceModels',
      () => savedGroqVoiceModels,
      models => {
        savedGroqVoiceModels = models;
      },
      'Voice models'
    )
  );

  // Update the Fish TTS models on button press
  attachModelEditor(fishTtsModelList, fishTtsModelAddButton);
  fishTtsModelSaveButton?.addEventListener('click', () =>
    saveGroqModels(
      fishTtsModelList,
      fishTtsModelStatus,
      fishTtsModelSaveButton,
      fishTtsModelAddButton,
      'setFishTtsModels',
      () => savedFishTtsModels,
      models => {
        savedFishTtsModels = models;
      },
      'TTS models'
    )
  );

  // Toggle API key visibility on button press
  groqApiKeyToggle?.addEventListener('click', () => {
    const showApiKey = groqApiKeyInput.type === 'password';
    groqApiKeyInput.type = showApiKey ? 'text' : 'password';
    groqApiKeyToggle.setAttribute('aria-pressed', String(showApiKey));
    groqApiKeyToggle.setAttribute('aria-label', showApiKey ? 'Hide API key' : 'Show API key');
    groqApiKeyToggle.title = showApiKey ? 'Hide API key' : 'Show API key';
  });

  // Fish Audio API key
  fishApiKeyInput?.addEventListener('input', () => {
    fishSaveApiKeyButton.disabled = fishApiKeyInput.value.trim() === savedFishApiKey;
    fishApiKeyStatus.textContent = '';
  });

  fishSaveApiKeyButton?.addEventListener('click', saveFishApiKey);

  // Toggle Fish Audio API key visibility on button press
  fishApiKeyToggle?.addEventListener('click', () => {
    const showApiKey = fishApiKeyInput.type === 'password';
    fishApiKeyInput.type = showApiKey ? 'text' : 'password';
    fishApiKeyToggle.setAttribute('aria-pressed', String(showApiKey));
    fishApiKeyToggle.setAttribute('aria-label', showApiKey ? 'Hide API key' : 'Show API key');
    fishApiKeyToggle.title = showApiKey ? 'Hide API key' : 'Show API key';
  });

  // Fish Audio voice ID
  fishVoiceIdInput?.addEventListener('input', () => {
    fishSaveVoiceIdButton.disabled = fishVoiceIdInput.value.trim() === savedFishVoiceId;
    fishVoiceIdStatus.textContent = '';
  });

  fishSaveVoiceIdButton?.addEventListener('click', saveFishVoiceId);

  // Brave API key input
  braveApiKeyInput?.addEventListener('input', () => {
    braveApiKeySaveButton.disabled = braveApiKeyInput.value.trim() === savedBraveApiKey;
    braveApiKeyStatus.textContent = '';
  });

  // Update API key on button press
  braveApiKeySaveButton?.addEventListener('click', saveBraveApiKey);

  // Toggle API key visibility on button press
  braveApiKeyToggle?.addEventListener('click', () => {
    const showApiKey = braveApiKeyInput.type === 'password';
    braveApiKeyInput.type = showApiKey ? 'text' : 'password';
    braveApiKeyToggle.setAttribute('aria-pressed', String(showApiKey));
    braveApiKeyToggle.setAttribute('aria-label', showApiKey ? 'Hide API key' : 'Show API key');
    braveApiKeyToggle.title = showApiKey ? 'Hide API key' : 'Show API key';
  });

  // Update start folder on button press
  chooseStartButton?.addEventListener('click', async () => {
    if (!window.capriSettings?.selectStartDirectory) return;

    chooseStartButton.disabled = true;
    try {
      const [selected] = (await window.capriSettings.selectStartDirectory()) || [];
      if (selected) await saveStartDirectory(selected);
    } catch (error) {
      startDirectoryStatus.textContent =
        "Couldn't select start folder: " + (error as Error).message;
    } finally {
      renderStartDirectory();
    }
  });

  // Reset start directory on button press
  resetStartButton?.addEventListener('click', () => saveStartDirectory(''));

  // Commit the username when Enter is pressed
  userNameInput?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      userNameInput.blur();
    }
  });

  // Open or close the timezone dropdown
  timeZoneToggle.addEventListener('click', () => {
    if (timeZoneOptions.hidden) openOptions();
    else closeOptions();
  });

  // Navigate the timezone dropdown with the keyboard from the toggle
  timeZoneToggle.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();

      openOptions(timeZoneSelect.selectedIndex + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();

      openOptions(event.key === 'Home' ? 0 : timeZoneSelect.options.length - 1);
    } else if (event.key === 'Escape' && !timeZoneOptions.hidden) {
      closeOptions();
    }
  });

  // Update the timezone when the user clicks on it
  timeZoneOptions.addEventListener('click', event => {
    const option = (event.target as HTMLElement).closest<HTMLElement>('[role="option"]');

    if (option) {
      chooseTimeZone(option.dataset['timeZone'] || '');
    }
  });

  // Keyboard navigation inside the timezone options
  timeZoneOptions.addEventListener('keydown', event => {
    const options = [...timeZoneOptions.querySelectorAll<HTMLElement>('[role="option"]')];

    const index = options.indexOf(document.activeElement as HTMLElement);

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();

      focusOption(index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();

      focusOption(event.key === 'Home' ? 0 : options.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();

      if (index >= 0) {
        chooseTimeZone(options[index]!.dataset['timeZone'] || '');
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeOptions(true);
    }
  });

  // Close the timezone dropdown when clicking outside it
  document.addEventListener('pointerdown', event => {
    if (timeZoneWrap && !timeZoneWrap.contains(event.target as Node)) {
      closeOptions();
    }
  });

  // Wire up each directory setting
  for (const directory of directorySettings) {
    directory.button?.addEventListener('click', () =>
      addDirectoryPaths(directory, directory.button, directory.selectMethod, directory.pickerPrompt)
    );

    // Add executable when the button is pressed
    directory.executableButton?.addEventListener('click', () =>
      addDirectoryPaths(
        directory,
        directory.executableButton,
        'selectExecutables',
        'Select executable files...'
      )
    );

    // Remove a path when its Remove button is pressed
    directory.list.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
        '[data-directory-path]'
      );
      if (!button) return;

      const directoryPath = button.dataset['directoryPath'] || '';
      saveDirectoryPaths(
        directory,
        directory.paths.filter(entry => entry !== directoryPath)
      );
    });

    // Clear stale status text while typing a nickname
    directory.list.addEventListener('input', event => {
      if ((event.target as HTMLElement).closest('[data-executable-path]')) {
        directory.status.textContent = '';
      }
    });

    // Commit executable nickname on Enter
    directory.list.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      const input = (event.target as HTMLElement).closest<HTMLInputElement>(
        '[data-executable-path]'
      );
      if (input) {
        event.preventDefault();
        input.blur();
      }
    });

    // Update executable nickname when input changes
    directory.list.addEventListener('change', event => {
      const input = (event.target as HTMLElement).closest<HTMLInputElement>(
        '[data-executable-path]'
      );
      if (input) saveExecutableNickname(directory, input);
    });
  }

  loadSettings();
}