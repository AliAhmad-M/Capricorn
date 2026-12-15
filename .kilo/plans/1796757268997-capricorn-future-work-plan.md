# Capricorn Future Work Plan (Next 1-2 Weeks)

## Overview
This plan covers high-impact improvements across features, code quality, platform support, UI/UX, performance, and DevOps for the Capricorn desktop assistant.

---

## Priority 1: Code Quality & Maintainability (Days 1-3)

### 1.1 Add TypeScript & Type Safety
- [ ] Add TypeScript config (`tsconfig.json`) with strict mode
- [ ] Convert `main.js`, `preload.js`, `brain.js`, `tools.js`, `renderer.js`, `settings.js` to `.ts`
- [ ] Add types for Electron APIs, IPC channels, settings schema
- [ ] Configure `npm run typecheck` script

### 1.2 Add Linting & Formatting
- [ ] Add ESLint with `@typescript-eslint`, `eslint-plugin-import`
- [ ] Add Prettier config
- [ ] Add `npm run lint` and `npm run format` scripts
- [ ] Fix existing lint issues

### 1.3 Add Unit Tests
- [ ] Add Vitest config
- [ ] Test utilities: `normalizeModelList`, `getTextModels`, `buildSystemPrompt`, `StreamCleaner`, `trimHistory`
- [ ] Test tool functions: `fetchUrl`, `webSearch`, `getCurrentDateTime`, file operations
- [ ] Add `npm run test` script

---

## Priority 2: Cross-Platform Support (Days 3-5)

### 2.1 Abstract System Monitoring
- [ ] Create `src/js/system-monitor.ts` interface with platform-specific implementations
- [ ] Move PowerShell logic to `system-monitor-win.ts`
- [ ] Add stub implementations for macOS/Linux (`system-monitor-mac.ts`, `system-monitor-linux.ts`)
- [ ] Use dynamic import based on `process.platform`

### 2.2 File Operations & Shell Integration
- [ ] Replace `shell.trashItem` with cross-platform alternative (e.g., `trash` npm package)
- [ ] Abstract `openPath` for non-Windows platforms
- [ ] Test known folder resolution on macOS/Linux

### 2.3 Settings Path Handling
- [ ] Verify `app.getPath('userData')` works consistently across platforms
- [ ] Test settings migration on all platforms

---

## Priority 3: Features & Capabilities (Days 5-8)

### 3.1 Conversation Persistence & Export
- [ ] Save conversation history to `settings.json` (or separate file) on each turn
- [ ] Add "Export conversation" button in settings (JSON/Markdown)
- [ ] Add "Clear history" option
- [ ] Load last N messages on startup for context continuity

### 3.2 Plugin/Extension System (Foundation)
- [ ] Define tool plugin interface in `brain.js`
- [ ] Allow loading tools from `plugins/` directory
- [ ] Add example plugin (e.g., calculator, timer)
- [ ] Document plugin API

### 3.3 Enhanced Web Search
- [ ] Add search provider abstraction (DuckDuckGo, Brave, Google Custom Search)
- [ ] Cache search results for 5 minutes to reduce API calls
- [ ] Add "Search again" button for failed queries

### 3.4 Voice Improvements
- [ ] Add VAD (Voice Activity Detection) for hands-free wake word
- [ ] Show transcription confidence
- [ ] Add "Push-to-talk" keyboard shortcut (global)

---

## Priority 4: UI/UX Polish (Days 8-10)

### 4.1 Accessibility
- [ ] Add ARIA labels to all interactive elements
- [ ] Ensure keyboard navigation works in settings
- [ ] Add high-contrast mode toggle
- [ ] Test with screen readers

### 4.2 Settings UX
- [ ] Add validation feedback inline (not just status text)
- [ ] Group related settings with collapsible sections
- [ ] Add "Test API key" buttons for Groq/Fish/Brave
- [ ] Show model capabilities/descriptions in model selection

### 4.3 Visual Polish
- [ ] Add loading skeletons for settings lists
- [ ] Smooth transitions between view modes
- [ ] Reduce motion option for animations
- [ ] Fix any layout issues at small window sizes

---

## Priority 5: Performance (Days 10-12)

### 5.1 Startup Optimization
- [ ] Lazy-load heavy modules (cheerio, groq-sdk, ws) on first use
- [ ] Defer model warmup until first user interaction
- [ ] Preload sprites asynchronously during splash screen
- [ ] Measure and log startup milestones

### 5.2 Runtime Performance
- [ ] Debounce settings saves (batch rapid changes)
- [ ] Cache discovered executables (invalidate on settings change)
- [ ] Reuse Groq client instance (already done, verify)
- [ ] Limit conversation history in memory (already 10 messages)

### 5.3 Bundle Size
- [ ] Analyze bundle with `electron-builder` stats
- [ ] Remove unused dependencies
- [ ] Consider Vite for faster dev builds

---

## Priority 6: DevOps & Release (Days 12-14)

### 6.1 CI/CD Pipeline
- [ ] GitHub Actions workflow for:
  - [ ] Typecheck + Lint + Test on PR
  - [ ] Build Windows/macOS/Linux artifacts on tag
  - [ ] Publish to GitHub Releases
- [ ] Add auto-updater (`electron-updater`)

### 6.2 Release Process
- [ ] Document release checklist
- [ ] Add changelog generation (`conventional-changelog`)
- [ ] Code signing for Windows (certificate needed)
- [ ] Notarization for macOS (Apple Developer account needed)

### 6.3 Monitoring
- [ ] Add error reporting (Sentry or self-hosted)
- [ ] Add opt-in usage analytics
- [ ] Log performance metrics (startup time, response latency)

---

## Out of Scope (Deferred)
- Full plugin marketplace
- Multi-user / multi-profile support
- Cloud sync for settings/history
- Mobile companion app
- LLM fine-tuning / custom models

---

## Execution Order

| Week | Focus | Key Deliverables |
|------|-------|------------------|
| 1 | Code Quality + Platform | TypeScript, Lint, Tests, Cross-platform system monitor |
| 2 | Features + Polish + DevOps | Conversation persistence, Plugin foundation, CI/CD, Release automation |

---

## Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| TypeScript migration breaks Electron main process | High | Convert incrementally, test each file |
| PowerShell tools fail on non-Windows | Medium | Abstract early, test on CI macOS/Linux runners |
| Settings migration loses user data | High | Backup `settings.json` before migration, test thoroughly |
| CI build times too slow | Medium | Cache `node_modules`, use matrix builds |

---

## Success Criteria
- [ ] `npm run typecheck`, `npm run lint`, `npm run test` all pass
- [ ] App launches and functions on Windows, macOS, Linux (basic)
- [ ] Conversation history persists across restarts
- [ ] CI builds and publishes artifacts on tag push
- [ ] No regressions in existing functionality