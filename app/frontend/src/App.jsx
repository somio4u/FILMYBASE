                    <ScreenplayDownload
                      className="cancel-button floating-agent-download"
                      backendUrl={BACKEND_URL}
                      runId={runId}
                      format={downloadFormat}
                      language={downloadLanguage}
                      label={downloadLanguage === 'or' ? t.floatingAgentDownloadButton : t.floatingAgentTranslateDownloadButton}
                    />
import AiMovieMaintenance from './AiMovieMaintenance.jsx'
import ScreenplayDownload from './ScreenplayDownload.jsx'
import MoneyMeter from './MoneyMeter.jsx'
import SmartScheduler from './SmartScheduler.jsx'
import AdPapers from './AdPapers.jsx'
import AiSettings from './AiSettings.jsx'
import SyncProduction from './SyncProduction.jsx'
import PacketPrep from './PacketPrep.jsx'
import AiMovieWriteAll from './AiMovieWriteAll.jsx'
import AduChat from './AduChat.jsx'
import AduAction from './AduCards.jsx'
import NamesPlaces from './NamesPlaces.jsx'
import { useState, useEffect, useRef, useMemo, useCallback, useContext, createContext, Fragment, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import ScriptEditor, { ScriptToolbar } from './ScriptEditor.jsx'
import StartProgress from './StartProgress.jsx'
import BuddyChat from './BuddyChat.jsx'
import AiMovieVoiceOrb from './AiMovieVoiceOrb.jsx'
import AiMovieSceneTools from './AiMovieSceneTools.jsx'
import AiMovieMultiChange from './AiMovieMultiChange.jsx'
import AiMovieRename from './AiMovieRename.jsx'
import ScriptDoctorPanel from './ScriptDoctorPanel.jsx'
import DialogueDoctorPanel from './DialogueDoctorPanel.jsx'
import { buildActs, groupLabel } from './screenplayActs.js'
import ScreenplayDoctorPanel from './ScreenplayDoctorPanel.jsx'
import { cleanForSave, collectCharacterNames } from './scriptDoc.js'
import { splitSceneContexts } from './sceneContexts.js'
import './App.css'
import { AI_ACTIVITY_EVENT, AI_WARP_EVENT } from './AiBackground.jsx'
import ProductionStudio, { PRODUCTION_WORKSPACES, LEGACY_VIEW } from './ProductionStudio.jsx'
import WorkspaceSources, { UsedSources } from './WorkspaceSources.jsx'
// the drafts screens are loaded only when first opened (keeps the first download small)
const DraftDashboard = lazy(() => import('./DraftDashboard.jsx'))
const OPEN_LAST_KEY = 'filmmaking-app:openLastDraft'
import MasterProjectBoard from './MasterProjectBoard.jsx'
import { stripActLabel, joinActs } from './joinActs.js'
import ErrorBoundary from './ErrorBoundary.jsx'
const DraftAgentPanel = lazy(() => import('./DraftAgentPanel.jsx'))
import AiMovieStudio, { AI_MOVIE_STUDIO_VIEWS, StageJudgeNote } from './AiMovieStudio.jsx'
import ProductionDossier from './ProductionDossier.jsx'
import DesignerWorkspace from './DesignerWorkspace.jsx'

// Lets MicInput/MicTextarea reach the shared dictation language + t
// anywhere in the tree without threading those two props through every
// intermediate component between App and wherever a text field lives.
const DictationContext = createContext(null)
function useDictationContext() {
  return useContext(DictationContext)
}

// Ticks up once a second for as long as `active` is true, resetting to 0
// whenever it goes false. Used to show a live elapsed-time count next to a
// long-running AI call so it's visibly still working, not stuck.
function useElapsedSeconds(active) {
  const [seconds, setSeconds] = useState(0)
  const startRef = useRef(null)

  useEffect(() => {
    if (!active) {
      setSeconds(0)
      startRef.current = null
      return undefined
    }
    startRef.current = Date.now()
    setSeconds(0)
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - startRef.current) / 1000)), 1000)
    return () => clearInterval(id)
  }, [active])

  return seconds
}

// There's no real backend progress to poll here — each of these is one
// blocking AI call, not a staged run like the auto-pipeline widget has.
// So the percentage is an ESTIMATE: it climbs quickly at first then eases
// off, capped at 95% until the call actually finishes (never claims 100%
// while still waiting, and never goes backwards). `estimatedSeconds` is a
// rough guess at how long this particular call usually takes — get it
// wrong and the bar just eases off sooner or later, it doesn't break.
function estimatedProgressPercent(elapsedSeconds, estimatedSeconds) {
  const timeConstant = estimatedSeconds / 2.3
  const percent = 100 * (1 - Math.exp(-elapsedSeconds / timeConstant))
  return Math.min(95, Math.round(percent))
}

function AnalyzingProgressBar({ active, label, estimatedSeconds = 30 }) {
  const seconds = useElapsedSeconds(active)
  if (!active) return null
  const percent = estimatedProgressPercent(seconds, estimatedSeconds)
  return (
    <div className="inline-progress">
      <div className="inline-progress-track">
        <div className="inline-progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <p className="inline-progress-label">
        {label} · {percent}% · {seconds}s
      </p>
    </div>
  )
}

// Env-driven so the same build works against localhost in dev and the
// deployed Render backend in production (set VITE_BACKEND_URL at build time).
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || 'http://localhost:4000'
// Reads a project's drafts. Reading never records anything: a project with no Draft 1 record yet comes back as needsSetup, and this
// asks for the explicit free POST /api/drafts/ensure once, then reads again.
async function fetchProjectDrafts(module, ref) {
  let r = await fetch(`${BACKEND_URL}/api/drafts?module=${module}&projectRef=${ref}`)
  if (r.ok) {
    const d = await r.json()
    if (!d.needsSetup) return d
    const made = await fetch(`${BACKEND_URL}/api/drafts/ensure`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ module, projectRef: ref }) })
    if (!made.ok) return d
    r = await fetch(`${BACKEND_URL}/api/drafts?module=${module}&projectRef=${ref}`)
    return r.ok ? r.json() : d
  }
  return null
}

const CURRENT_CONCEPT_STORAGE_KEY = 'filmmaking-app:currentConceptId'
// shown on a beat that "Write the whole screenplay" approved for the person (it can still be read and changed; "Approve all" is the person's own sign-off)
const AI_MOVIE_AUTO_APPROVED_NOTE = { en: '🤖 approved automatically — not read by you yet', hi: '🤖 अपने आप approve हुआ — आपने अभी पढ़ा नहीं', or: '🤖 ନିଜେ ନିଜେ ଅନୁମୋଦିତ — ଆପଣ ଏବେ ପଢ଼ିନାହାଁନ୍ତି' }
const CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY = 'filmmaking-app:currentAiMovieProjectId'

// Every fetch() in this file targets our own backend — patched once here so
// the session cookie (set by /api/auth/login) rides along on every request
// without having to add `credentials: 'include'` to dozens of call sites
// individually.
const nativeFetch = window.fetch.bind(window)

// A browser that refuses cross-site cookies (iPhone Safari, Chrome with "block third-party cookies", some app WebViews) never sends the login
// cookie, because this page (Vercel) and the server (Render) are different sites: the login looked fine but every later call came back
// "Please log in." For such a browser the login's session token is kept here and sent with every request in an Authorization header (the server
// accepts it like the cookie; see sessionTokenOf in server.js). A browser whose cookie works never stores it.
const SESSION_TOKEN_KEY = 'filmybase:sessionToken'
const savedSessionToken = () => { try { return localStorage.getItem(SESSION_TOKEN_KEY) } catch { return null } }
const saveSessionToken = (token) => { try { if (token) localStorage.setItem(SESSION_TOKEN_KEY, token); else localStorage.removeItem(SESSION_TOKEN_KEY) } catch { /* private window: the login just lasts until the page is closed */ } }
const withLoginHeader = (headers, token) => { const out = new Headers(headers ?? {}); out.set('Authorization', `Bearer ${token}`); return out }

// A download link opens in the browser without the Authorization header, so for such a browser the file is fetched with it and then saved
async function downloadWithLogin(url) {
  const response = await fetch(url)
  if (!response.ok) { window.alert((await response.json().catch(() => ({}))).error || 'The download did not work. Please log in again.'); return }
  const name = /filename="?([^";]+)"?/i.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'download'
  const blobUrl = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000)
}
// The server's answer as JSON, or a plain sentence about what came back instead (a proxy's HTML error page, a gateway timeout …) — so a failed
// long request says WHAT happened instead of only "Oops".
async function readServerAnswer(response) {
  const text = await response.text().catch(() => '')
  try { return { data: JSON.parse(text), problem: null } } catch { return { data: null, problem: `The server answered with HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''} instead of a normal answer.` } }
}

document.addEventListener('click', (event) => {
  const link = event.target.closest?.('a[href]')
  if (!savedSessionToken() || !link || !link.href.startsWith(`${BACKEND_URL}/api/`)) return
  event.preventDefault()
  downloadWithLogin(link.href)
}, true)
// Any save / generate / rewrite request (not the background polling GETs)
// also tells the animated AI background the AI is working, so it speeds up
// and glows until the answer comes back.
window.fetch = (url, options = {}) => {
  const method = (options.method || 'GET').toUpperCase()
  const signalsWork = method !== 'GET' && String(url).startsWith(BACKEND_URL)
  if (signalsWork) window.dispatchEvent(new CustomEvent(AI_ACTIVITY_EVENT, { detail: { delta: 1 } }))
  const token = savedSessionToken()
  const request = nativeFetch(url, { ...options, ...(token && String(url).startsWith(BACKEND_URL) ? { headers: withLoginHeader(options.headers, token) } : {}), credentials: 'include' })
  if (signalsWork) {
    const done = () => window.dispatchEvent(new CustomEvent(AI_ACTIVITY_EVENT, { detail: { delta: -1 } }))
    request.then(done, done)
  }
  return request
}

const LABELS = {
  en: {
    heading: 'Filmmaking App',
    loginWelcomeHeading: "Hey, welcome back! Log in and let's get filming.",
    openMenuLabel: 'Open menu',
    closeMenuLabel: 'Close menu',
    usernameLabel: 'Username',
    passwordLabel: 'Password',
    loginButton: 'Log in 👋',
    loggingInLabel: 'Hang on, letting you in…',
    logoutButton: 'Log out',
    manageUsersButton: 'Team & logins',
    assignProjectPlaceholder: 'Pick a project…',
    roleAdmin: 'Admin',
    roleDirector: 'Director',
    roleProductionManager: 'Production Manager',
    roleProductionOnly: 'Production only',
    roleScreenplayWriter: 'Story & Screenplay Writer (one project you give him: story, screenplay & dialogues)',
    roleIndependentWriter: 'Independent Writer (no project given — he creates his own projects)',
    writerLastWorked: (when, where) => `last worked ${when}${where ? ` — ${where}` : ''}`,
    writerNeverWorked: 'has not opened it yet',
    workDetailsButton: '📋 Work details',
    workDetailsNone: 'No work recorded yet (the record starts from the day this was added).',
    workDetailsNote: 'Recorded from the day this was added; earlier work is not in this list.',
    workEpisode: (i) => (i === null || i === undefined ? 'Whole script / film' : `Episode ${i + 1}`),
    workEpisodeLine: (e) => `${e.changes} change${e.changes === 1 ? '' : 's'} in ${e.scenes} scene${e.scenes === 1 ? '' : 's'}, opened ${e.opens}×`,
    workFirstLast: (a, b) => `first ${a} · last ${b}`,
    workActions: { write: 'wrote a scene (AI)', edit: 'edited a scene', changes: 'asked the AI for changes', undo: 'undo', redo: 'redo', voice: 'spoke a scene', add: 'added a scene', delete: 'deleted a scene', move: 'moved a scene', heading: 'changed a scene heading', duplicate: 'copied a scene', rename: 'renamed a character', convert: 'changed the language', open: 'opened', tag: 'tagged a scene', tagdone: 'marked a scene done' },
    workRecent: 'Latest actions',
    reviewTitle: (i) => (i === null || i === undefined ? '🕘 Review changes — whole script' : `🕘 Review changes — Episode ${i + 1}`),
    historyEpisodeLine: (e) => `${e.totalChanges} change${e.totalChanges === 1 ? '' : 's'} in ${e.changedScenes} of ${e.sceneCount} scenes`,
    historyNever: 'no scene changed after it was first written',
    historySceneLine: (s) => (s.changes === 0 ? 'not changed' : `${s.changes} change${s.changes === 1 ? '' : 's'}, last ${new Date(s.lastAt).toLocaleString()}`),
    historySource: { ai: 'Created by AI', edited: 'Edited by hand', imported: 'Imported from a file' },
    historyBy: (who) => (who ? ` by ${who}` : ''),
    reviewPeople: (people) => `Changes by: ${people.map((p) => `${p.label} ${p.changes}`).join(', ')}`,
    historyVersion: (n, at, source) => `Version ${n} — ${at} — ${source}`,
    newUserMissingFields: (fields) => `Hold on, you still need to fill in: ${fields}.`,
    newUserNeedsProject: 'Pick which project this login can open (or choose "Production only" — that one needs no project).',
    emptyGreeting: "Bro, drop your idea here — let's see where it goes!",
    newIdeaButton: 'Got a new idea?',
    regeneratePlaceholder: 'Hit Enter for 2 fresh options, or type a note first',
    lockedBadgeLabel: 'Locked',
    sidebarHistoryLabel: 'Your projects',
    sidebarHistoryNote: "Everything you've saved — tap one to open it.",
    sidebarNewProject: 'New project',
    renameProjectPrompt: "What's the new name for this project?",
    renameIconTitle: 'Rename project',
    agentsSectionTitle: 'Agents',
    masterProjectListLabel: 'All projects',
    storyAgentLabel: 'Story & Screenplay',
    productionAgentLabel: 'Production Management',
    masterProjectListHeading: 'All your projects',
    loadingLabel: 'Loading…',
    ongoingProjectsHeading: 'Rolling / Pre-production',
    inDevelopmentProjectsHeading: 'Still cooking',
    noProjectsInStageNote: 'Nothing here yet.',
    noOneAssignedNote: 'No one on this yet',
    writerRoleLabel: 'Writer',
    independentWriterRoleLabel: 'Independent writer',
    adRoleLabel: 'AD',
    directorRoleLabel: 'Director',
    newProductionButton: 'Start a new production',
    importScreenplayIntro: "Production Management just needs a finished screenplay — doesn't matter if you wrote it here or somewhere else.",
    uploadScreenplayFileButton: 'Upload screenplay file',
    screenplayFileFormatsNote: 'Works with Final Draft (.fdx), Scrite (.scrite), Word (.docx/.doc), PDF, and plain text.',
    importScreenplayOrPaste: 'Or just paste it here:',
    importScreenplayPlaceholder: 'Paste your whole screenplay here…',
    importScreenplayButton: 'Bring in screenplay',
    importingScreenplayLabel: 'Hang on, reading your screenplay…',
    reimportScreenplayButton: 'Upload the new draft',
    reimportScreenplayIntro: "Paste the writer's newer draft below. Scene numbers, cast, contact numbers and photos you've already put in stay as they are — you'll get a quick summary of what's new or missing so you can check it.",
    reimportingScreenplayLabel: 'Hang on, checking the new draft…',
    confirmReimportScreenplayButton: 'Update screenplay',
    reimportChangesHeading: "Screenplay updated — here's what changed:",
    reimportAddedScenesLabel: 'New scenes',
    reimportRemovedScenesLabel: 'Scenes not in the script anymore',
    reimportAddedCharactersLabel: 'New characters',
    reimportRemovedCharactersLabel: "Characters we can't find anymore (their cast info is kept — remove them yourself if that's on purpose)",
    reimportAddedLocationsLabel: 'New locations',
    reimportRemovedLocationsLabel: "Locations we can't find anymore (kept — remove them yourself if that's on purpose)",
    reimportShootScheduleWarning: "Heads up: you already have a shoot schedule for this project. Scene numbers or order may have changed, so regenerate it to make sure the shoot days still match the right scenes.",
    stageIdeaLabel: 'Idea',
    stageSynopsisLabel: 'Story Synopsis',
    stageThreeActLabel: 'Three-act',
    stageSceneListLabel: 'Scene One-liners',
    stageOptionalLabel: 'Optional',
    stageCharactersLabel: 'Characters',
    stageBitSheetLabel: 'Bit Sheet',
    stageScreenplayLabel: 'Screenplay',
    stageProductionLabel: 'Production',
    stageBreakdownLabel: 'Script Breakdown',
    stageCrewLabel: 'Crew',
    stageScheduleLabel: 'Shoot Schedule',
    stageClapboardLabel: 'Clapboard',
    stageAdLabel: 'For Assistant Directors',
    appModeSettingsOption: 'Settings',
    appModeSettingsHint: 'The Google AI key the whole app uses (Vertex file or API key) — paste it here, no deploy needed (admin only)',
    stageSmartLabel: 'Smart Scheduler',
    adHeading: 'For Assistant Directors',
    sceneNamesButton: 'Names & places',
    sceneNamesBack: 'Close',
    clapboardSceneLabel: 'Scene',
    clapboardPickFromSchedule: 'Pick from schedule…',
    clapboardSceneManualPlaceholder: 'Or type the scene number',
    clapboardShotLabel: 'Shot',
    clapboardTakeLabel: 'Take',
    clapboardTapHintStart: 'Tap Shoot to roll',
    clapboardTapHintStop: 'Tap Shoot to cut',
    clapboardLogError: "Oops, that clap didn't save — check your internet and try again.",
    clapboardHistoryHeading: 'Clap history',
    clapboardHistoryEmpty: 'No claps yet.',
    clapboardNoBannerLabel: 'No show banner yet',
    clapboardChangeBannerButton: 'Change banner',
    clapboardUploadingBannerLabel: 'Uploading…',
    crewHeading: 'Crew',
    downloadAllCrewExcelLabel: 'Download whole crew (Excel)',
    artDepartmentHeading: 'Art Department',
    costumeDepartmentHeading: 'Costume Department',
    directionTeamHeading: 'Direction Team',
    productionTeamHeading: 'Production Team',
    otherCrewHeading: 'Other / extra crew',
    crewGroupHeading: 'Crew',
    crewNameLabel: 'Name',
    crewRoleLabel: 'Role / Job',
    crewContactLabel: 'Phone number',
    crewPhotoLabel: 'Photo',
    crewCharacterLabel: 'Character',
    addCrewMemberButton: 'Add',
    removeCrewMemberButton: 'Remove',
    modifyCrewMemberButton: 'Edit',
    noCrewMembersYet: 'Nobody added yet.',
    allCharactersCastNotice: 'Every character is cast!',
    castingActorNamePlaceholder: "Who's playing this role?",
    locationConfirmedNamePlaceholder: 'Final location name / address',
    awaitingFormatPlaceholder: 'Hang on, building your pitch deck…',
    revisePitchDeckPlaceholder: 'What should change in the pitch deck? Type it and hit Enter…',
    reviseCharacterSheetPlaceholder: 'What should change in the characters? Type it and hit Enter…',
    reviseThreeActPlaceholder: 'What should change in the three-act structure? Type it and hit Enter…',
    reviseBitSheetPlaceholder: 'What should change in the bit sheet? Type it and hit Enter…',
    reviseSceneListPlaceholder: 'What should change in the scene list? Type it and hit Enter…',
    reviseSchedulePlaceholder: 'What should change in the shoot schedule? Type it and hit Enter…',
    idlePlaceholder: 'Nothing to change right now — use the buttons above to keep going',
    changesChatToggleLabel: 'Ask for changes',
    changesChatHeading: 'Changes',
    changesChatEmptyNote: "Type a change below — it'll show up here, along with what happened.",
    changesChatWorkingLabel: 'On it, bro',
    generateIdeaButton: 'Give me an idea',
    micButtonTitle: "Talk instead of typing — Odia, Hindi or English, I'll write it down",
    micTranscribingTitle: 'Writing down what you said…',
    micButtonListeningTitle: "I'm listening… click to stop",
    micLanguageSelectTitle: "Which language will you speak?",
    micLanguageEnglish: 'EN',
    micLanguageHindi: 'HI',
    micLanguageOdia: 'OR',
    changesChatAppliedMessage: '✅ Done — changed it and redid it for you.',
    changesChatErrorMessage: '⚠️ Oops, something went wrong — try again.',
    agentChatInputPlaceholder: 'Ask me anything or tell me what to change — add a photo if it helps…',
    agentChatAttachPhotoLabel: 'Add a photo (handwritten note or cast photo)',
    useCameraLabel: 'Use camera',
    attachDocumentLabel: 'Add a document (PDF or Word)',
    cameraModalHeading: 'Snap a photo',
    captureButtonLabel: 'Click',
    captureAnotherButtonLabel: 'Take another',
    doneCapturingButtonLabel: 'Done',
    whatIsThisPrompt: "What's this?",
    describeAttachmentPlaceholder: "What's this? Tell me a bit, then send…",
    cameraAccessError: "Couldn't open the camera — check your browser's camera permission and try again.",
    cameraNotAvailableError: "This browser doesn't have a camera option.",
    agentChatPhotoAttachedNote: 'Photo added',
    agentChatCancelledNote: 'Cancelled — nothing got changed.',
    agentChatGreetingHi: 'Hey',
    agentChatGreetingPrompt: "What's the plan today?",
    scheduleSuggestion1: 'Change something in a scene',
    scheduleSuggestion2: 'Swap who plays a character',
    scheduleSuggestion3: "Ask what's being shot on a day",
    breakdownSuggestion1: 'Swap who plays a character',
    breakdownSuggestion2: 'Ask about the cast list',
    breakdownSuggestion3: 'Ask about locations or props',
    exportButtonLabel: 'Save project',
    exportingProjectLabel: 'Saving…',
    connectGoogleContactsButton: 'Connect Google Contacts',
    googleContactsConnectedLabel: '✅ Google Contacts connected',
    googleContactsConnectedNotice: 'Done — Google Contacts connected.',
    googleContactsErrorNotice: "Couldn't connect Google Contacts. Try again?",
    pickFromContactsButton: 'Pick from Google Contacts',
    downloadAuditionSidesButton: 'Download character script',
    auditionSidesHint: "Every scene this character is in, with their actual dialogue pulled from the script — or what they're doing in scenes where they don't talk — so you can send the actor the full packet for a self-tape audition.",
    sendWhatsAppButton: 'Send on WhatsApp',
    sendingWhatsAppLabel: 'Getting it ready…',
    invalidPhoneNumberNotice: "Hmm, this number doesn't look right for WhatsApp.",
    whatsAppShareLinkErrorNotice: "Couldn't make the WhatsApp link. Try again?",
    searchContactsPlaceholder: 'Search contacts…',
    loadingContactsLabel: 'Loading contacts…',
    noContactsFound: 'No one matches that.',
    importButtonLabel: 'Open project',
    importInvalidFile: "Hmm, this doesn't look like a project file exported from here.",
    pinIconTitle: 'Pin project',
    unpinIconTitle: 'Unpin project',
    deleteIconTitle: 'Delete project',
    deleteProjectConfirm: "Sure you want to delete this project? It's gone for good — can't undo this.",
    bulkDeleteProjectsConfirm: (count) => `Sure you want to delete ${count} selected project${count === 1 ? '' : 's'}? Deleted for good — can't undo this.`,
    selectProjectCheckboxTitle: 'Select this project',
    deleteSelectedProjectsButton: (count) => `Delete selected (${count})`,
    deletingSelectedProjectsButton: 'Deleting…',
    startStageLabel: 'Start from:',
    startStageIdea: 'Idea',
    startStageSynopsis: 'Synopsis',
    startStageBitSheet: 'Bit Sheet',
    startStageSceneList: 'Scene One-Liners',
    skipPastePlaceholderIdea: 'Paste your idea here…',
    skipPastePlaceholderSynopsis: 'Paste your synopsis or pitch here…',
    skipPastePlaceholderBitSheet: 'Paste your Bit Sheet (plot points) here…',
    skipPastePlaceholderSceneList: 'Paste your scene-by-scene one-liners here…',
    skipRuntimeLabel: 'Roughly how long is it? (minutes)',
    skipContinueButton: "Let's go",
    skipContinueButtonLoading: 'On it…',
    skipQuotaNote: "Heads up: this quietly makes up short, matching earlier stages so the rest of the app works normally — it uses a few extra AI calls (worth knowing, since the free tier has a daily limit).",
    instruction: 'Type your movie idea below, then hit "Give me an idea".',
    placeholder: 'e.g. A fisherman on the Odisha coast finds a boat that comes back from the sea empty every full moon...',
    generate: 'Generate',
    generating: 'On it…',
    storylineSuggestions: 'A few story ideas for you:',
    optionLabel: (n) => `Option ${n}`,
    chooseThisOne: 'Go with this one',
    appModeQuestion: 'What are we making today — a movie or an AI movie?',
    appModeMovieOption: 'Movie',
    appModeAiMovieOption: 'AI Movie',
    appModeMovieHint: 'Write it, plan it, shoot it — your film, start to finish',
    appModeAiMovieHint: 'Make the whole film with AI — story to screen',
    appModeMoneyOption: 'Money Meter',
    appModeMoneyHint: 'What every project and every user has spent on AI (admin only)',
    appModeSchedulerOption: 'Smart Scheduler',
    appModeSchedulerHint: 'An agent that plans the whole shoot in the days you give (admin only)',
    aiMovieProductionLabel: 'Production',
    aiMovieAnalyzeIntro: "Paste anything — a concept, story, synopsis, bit sheet, or screenplay — and I'll tell you what stage it's at.",
    aiMovieAnalyzePlaceholder: 'Paste anything here…',
    aiMovieAnalyzeButton: 'Check it',
    aiMovieAnalyzingLabel: 'Taking a look…',
    aiMovieStageResultConcept: "This one's at the Concept stage.",
    aiMovieStageResultStory: "This one's at the Story stage.",
    aiMovieStageResultSynopsis: "This one's at the Synopsis stage.",
    aiMovieStageResultBitsheet: "This one's at the Bit Sheet stage.",
    aiMovieStageResultScreenplay: "This one's at the Screenplay stage.",
    aiMovieStageResultOther: "Hmm, I can't say for sure which stage this is.",
    aiMovieProceedButton: 'Go ahead',
    aiMovieBackfillingLabel: 'Hang on, filling in the earlier stages…',
    aiMovieBackfillNoteEarliest: "This is already the very first stage — nothing before it to fill in.",
    aiMovieBackfillNoteOther: "Couldn't tell the stage for sure, so I didn't fill anything in automatically.",
    aiMovieStoryLayerHeading: 'Story',
    aiMovieSynopsisLayerHeading: 'Synopsis',
    aiMoviePlotLayerHeading: 'Plot',
    aiMovieCharacterArcLayerHeading: 'Character Arc',
    aiMovieReferenceHeading: 'Reference Material',
    aiMovieReferenceIntro: "Give the agents extra stuff to work from — a real book your story's based on, or your own character/property/art details — and they'll treat it as the final word instead of making things up. Whatever you add gets read and sorted automatically, no need to label anything.",
    aiMovieReferencePastePlaceholder: 'Paste text here…',
    aiMovieReferenceAddButton: 'Add',
    aiMovieReferenceAddingLabel: 'Adding…',
    aiMovieReferenceUploadButton: 'Upload files (PDF, Word, text, markdown, or a .zip of a bunch)',
    aiMovieReferenceUploadingLabel: 'Uploading…',
    aiMovieReferenceEmptyNote: 'Nothing added yet.',
    aiMovieReferenceRemoveTitle: 'Remove',
    aiMovieReferenceUntitledLabel: 'Untitled',
    aiMovieGenerateFromReferenceButton: 'Make a story from this material',
    aiMovieGeneratingFromReferenceLabel: 'Hang on, writing…',
    aiMovieStageLabelStory: 'Story',
    aiMovieStageLabelSynopsis: 'Synopsis',
    aiMovieStageLabelCharacterArc: 'Characters',
    aiMovieStageLabelThreeAct: 'Three-Act Structure',
    aiMovieStageLabelPlot: 'Beat Sheet',
    aiMovieStageLabelScreenplay: 'Screenplay',
    aiMovieGenerateStageButton: (label) => `Make the ${label}`,
    aiMovieGeneratingStageLabel: 'Hang on, writing…',
    aiMovieAllStagesLockedNote: 'All locked in, bro — Story, Synopsis, Characters, Three-Act Structure, Beat Sheet, and Screenplay are all approved.',
    aiMovieThreeActTurningPointLabel: 'Turning point',
    aiMovieDeleteProjectButton: 'Delete',
    aiMovieDeleteProjectConfirm: "Sure you want to delete this AI Movie project? It's gone for good — there's no undo.",
    aiMovieSeedAkhadaButton: 'New story: Akhada (from your uploaded files)',
    aiMovieSeedingAkhadaLabel: 'Setting it up…',
    aiMovieFillAkhadaStagesButton: 'Fill Synopsis → Beat Sheet from your files (no re-review)',
    aiMovieFillingAkhadaStagesLabel: 'Filling it in…',
    aiMovieFillBeatDurationsButton: 'Pull exact beat times from your files',
    aiMovieFillingBeatDurationsLabel: 'Syncing…',
    aiMovieFillBeatDurationsResultNote: (updated, total) => `Done — ${updated} of ${total} beats now have their exact time.`,
    aiMovieScreenplayGenerateButton: 'Write the screenplay',
    aiMovieScreenplayStartingLabel: 'Getting started…',
    aiMovieScreenplayBeatWritingLabel: "Hang on, writing this beat's scenes…",
    aiMovieScreenplayBeatWaitingLabel: "This beat is not written yet — the beats are written one after the other, and this one is waiting for its turn. The card above shows what is being written right now (if nothing is, press “Write the whole screenplay”).",
    aiMovieScreenplayBeatErrorLabel: 'Oops, something went wrong writing this beat.',
    aiMovieScreenplayRetryButton: 'Try again',
    aiMovieBeatShortNote: 'This beat is shorter than its Beat Sheet time — hit "Extend to…" below (everything already written stays).',
    aiMovieBeatLongNote: 'This beat runs longer than its Beat Sheet time — use "Ask AI to change it" on a scene to tighten it.',
    aiMovieDoctorButton: 'Script Doctor',
    aiMovieDoctorRerunButton: 'Run Script Doctor again',
    aiMovieDoctorRunningLabel: 'Checking this beat…',
    aiMovieDoctorNoNotes: 'All good — no real problems in this beat.',
    aiMovieDoctorMajor: 'MAJOR',
    aiMovieDoctorMinor: 'minor',
    aiMovieDoctorSceneLabel: (n) => `Scene ${n}`,
    aiMovieDoctorWholeBeatLabel: 'Whole beat',
    aiMovieDoctorCategoryLabels: { pacing: 'Pacing', story_logic: 'Story logic', continuity: 'Continuity', character: 'Character', setup_payoff: 'Setup / payoff', world_rules: 'World rules', emotion: 'Emotion', interval: 'Interval' },
    aiMovieDoctorFixLabel: 'Fix',
    aiMovieDoctorApplyButton: 'Use this fix',
    aiMovieDoctorApplyingLabel: 'Applying…',
    aiMovieDoctorAppliedLabel: '✓ Applied',
    aiMovieDoctorSceneChangedLabel: 'This scene changed after the check — run Script Doctor again.',
    aiMovieDoctorUseInRequestChangesButton: 'Use it to ask AI for changes',
    aiMovieDoctorWholeBeatWarning: 'Heads up: this rewrites the whole beat — its scenes and dialogue get replaced. Tweak the fix if you want, then hit "Send it".',
    aiMovieSongSheetLabel: 'Song',
    aiMovieWriteSongSheetButton: 'Write the song sheet',
    aiMovieRewriteSongSheetButton: 'Rewrite song sheet',
    aiMovieWritingSongSheetLabel: 'Hang on, writing the song sheet…',
    aiMovieSongSituationLabel: 'Situation',
    aiMovieSongPurposeLabel: 'What changes',
    aiMovieSongMoodLabel: 'Mood',
    aiMovieSongMusicLabel: 'Music',
    aiMovieSongSingersLabel: 'Singers',
    aiMovieSongLyricistBriefLabel: 'Notes for the lyricist',
    aiMovieSongPicturizationLabel: "How it's shot",
    aiMovieSetIntervalButton: (minutes) => (minutes ? `Put the interval after this beat (at ${minutes} min)` : 'Put the interval after this beat'),
    aiMovieRemoveIntervalButton: 'Remove interval',
    aiMovieIntervalMarker: '— INTERVAL after this beat —',
    aiMovieScenePurposeLabels: { plot_advancing: 'Plot', character_revealing: 'Character', both: 'Plot + Character' },
    aiMovieScreenplayPdfButton: (lang) => `Download screenplay PDF (${lang === 'hi' ? 'Hindi' : 'English'})`,
    aiMovieExtendToTargetButton: (target) => `Extend to ${aiMovieDurationText(target, 'sec', 'min')}`,
    aiMovieExtendingToTargetLabel: 'Hang on, stretching this beat…',
    aiMovieExtendToTargetNote: 'Every scene and line already written stays — it only adds more screenplay (dialogue first, then new scenes) until the beat hits its Beat Sheet time.',
    aiMovieScreenplayBeatOfLabel: (index, total) => `Beat ${index} of ${total}`,
    aiMovieScreenplayAllApprovedNote: 'Full screenplay draft done, bro — every beat approved!',
    aiMovieReviseSceneButton: 'Ask AI to change it',
    aiMovieReviseSceneCancelButton: 'Cancel',
    aiMovieReviseScenePlaceholder: 'Optional — tell it what to change, e.g. "make it longer", "change the mood", "fix the ending" (leave it blank and the AI will improve it on its own)',
    aiMovieReviseSceneSubmitButton: 'Send it',
    aiMovieRevisingSceneLabel: 'Making the changes…',
    aiMovieSceneDurationLabel: (minutes) => `Length: ~${aiMovieDurationText(minutes, 'sec', 'min')}`,
    aiMovieTotalRuntimeLabel: (total, target) => `Rough total: ${aiMovieDurationText(total, 'sec', 'min')} (aiming for ${aiMovieDurationText(target, 'sec', 'min')})`,
    aiMovieWriteDialogueButton: 'Write dialogue',
    aiMovieRewriteDialogueButton: 'Rewrite dialogue',
    aiMovieDialogueCancelButton: 'Cancel',
    aiMovieDialoguePlaceholder: 'Optional — any direction for the dialogue, e.g. "make this a tense argument" (leave it blank and the AI decides)',
    aiMovieBeatNarrationButton: 'Narration for this whole beat',
    scriptThemeLabel: 'Page colour',
    movieScriptNotWrittenLabel: 'not written yet',
    movieScriptNotWrittenShort: 'not written',
    movieScriptOutlineLabel: 'Outline',
    movieScriptApproveFirstNote: 'Approve the scene list below first, then we can start writing scenes.',
    movieScriptEditSubmitNote: `Hit "Save my changes" — the AI fixes spelling, grammar and language (action lines in English, dialogue in this scene's language — e.g. English or romanized text in an Odia scene), keeps your words and events, puts it in Final Draft form (CHARACTER names in capitals, (CONT'D), transitions like CUT TO:, tidy spacing) and saves it as a new version.`,
    movieScriptCheckNote: 'Once the script is written: checks every written scene — spelling, grammar and language — and keeps your content. Each fixed scene is saved as a new version.',
    movieScriptCheckConfirm: (scenes, calls) => `Check the full script? It goes through all ${scenes} written scenes — about ${calls} AI call${calls === 1 ? '' : 's'}, and it can take a few minutes. It runs in the background.`,
    movieScriptCheckRunningLabel: (done, total) => `Checking scenes… ${done} of ${total || '…'}`,
    movieScriptCheckShowReport: (fixes, scenes) => `Show report (${fixes} fixes in ${scenes} scenes)`,
    movieScriptCheckSceneLabel: (number, heading) => `Scene ${number}: ${heading}`,
    movieScriptCheckChangedNote: (count) => `${count} line(s) fixed.`,
    movieBreakdownStaleNote: 'Heads up: the script changed after the Script Breakdown was made — run the breakdown again in Production to bring it up to date.',
    aiMovieScriptCheckButton: '✔ Check full script',
    aiMovieScriptCheckRunningLabel: (done, total) => `Checking beat ${Math.min(done + 1, total)} of ${total}…`,
    aiMovieScriptCheckNote: 'Once the script is written: checks every written beat — spelling, grammar and language in both Hindi and English — and keeps your content.',
    aiMovieScriptCheckRunningNote: 'Running in the background — keep working, bro. Fixed scenes show up as each beat finishes.',
    aiMovieScriptCheckDoneNote: (finishedAt, failed) => `Last full check: ${finishedAt ? new Date(finishedAt).toLocaleString() : ''}${failed ? ` — ${failed} beat(s) couldn't be checked, run it again to retry` : ''}.`,
    aiMovieScriptCheckConfirm: (beats) => `Check the full script? It goes through all ${beats} written beats — about ${beats} AI calls, and it takes a few minutes. It runs in the background.`,
    aiMovieScriptCheckShowReport: (fixes, beats) => `Show report (${fixes} fixes in ${beats} beats)`,
    aiMovieScriptCheckHideReport: 'Hide report',
    aiMovieScriptCheckBeatLabel: (number, title) => `Beat ${number}: ${title ?? ''}`,
    aiMovieScriptCheckSceneLabel: (number) => `Scene ${number}`,
    aiMovieScriptCheckBeatFailed: "Couldn't check this beat — run the check again to retry.",
    scriptEditStartButton: '✎ Edit this scene',
    scriptEditEditingNote: `You're editing right on the page — just type, then hit "Save my changes" under the scene.`,
    scriptEditDoubleClickHint: 'Double-click to edit this scene',
    screenplayDownloadEpisode: (number) => `⬇ Grab Episode ${number}`,
    screenplayDownloadAllEpisodes: '⬇ Grab all episodes',
    screenplayDownloadFilm: '⬇ Grab the screenplay',
    approvalButtonEpisode: (n) => `⬇ Episode ${n} — approval format (Word)`,
    approvalButtonFilm: '⬇ Approval format (Word)',
    approvalButtonAll: '⬇ All episodes — approval format (zip)',
    directorEpisode: (n) => `⬇ Episode ${n} — Director Screenplay`,
    directorFilm: '⬇ Director Screenplay',
    directorAll: '⬇ All episodes — Director Screenplay',
    approvalRunning: (done, total) => (total ? `Preparing… ${done} of ${total} scenes` : 'Preparing…'),
    approvalReady: (name) => `✅ File ready — tap here to save ${name}`,
    syncConflict: (label, by) => `${by || 'Someone'} changed ${label} while you were on it. Your words are safe — choose:`,
    syncTakeTheirs: 'Load their version',
    syncKeepMine: 'Keep mine',
    syncEditing: (who, where) => `${who} is editing ${where}`,
    syncEditingThis: (who) => `${who} is editing this scene right now`,
    sceneTagLabels: { change: 'Change', check: 'Check', new: 'New', done: 'Done' },
    sceneTagPanelTitle: 'Tag this scene (for the writer)',
    sceneTagOpen: 'Tag',
    sceneToolsOpen: 'Tools',
    sceneToolsClose: 'Close',
    sceneTagNotePlaceholder: 'Note for the writer (optional)',
    sceneTagClear: 'Remove tag',
    sceneTagMarkDone: 'Mark done',
    sceneTagDoneBy: (who) => `done by ${who}`,
    tagOnlyTasks: (n) => `Only scenes to work on (${n})`,
    tagShowAll: 'Show all scenes',
    tagNext: '▶ Next scene to work on',
    tagNoneLeft: 'Nothing left to work on in this episode.',
    approvalLost: 'The server was restarted while the file was being prepared. Please press the button once more — what is already done is remembered.',
    approvalNote: 'For approval, not for the shoot. The AI retells each scene in Hinglish with the cue lines; the first time takes a few minutes, later downloads are quick.',
    downloadFormatWord: 'Word',
    scriptRequestChangesWhileEditingNote: 'Want the AI to change it? First save or cancel your edit below the scene.',
    productionStatusLoadError: "Couldn't load the production status — refresh and try again.",
    closeLabel: 'Close',
    voiceButtonLabel: 'Speak here',
    voiceButtonHint: 'Click here to speak',
    voiceTargetScene: (number) => `Goes into scene ${number}`,
    voiceListeningLabel: "I'm listening…",
    voiceListeningHint: 'Go ahead — say it the way you see it. Odia, Hindi or English, all fine.',
    voiceStopLabel: 'Click when you’re done',
    voiceThinkingLabel: 'Writing it in…',
    voiceWritingLabel: 'Got it — turning that into screenplay lines…',
    voiceAdded: (count, transcript) => `Added ${count} line${count === 1 ? '' : 's'} to the scene. I heard: “${transcript}”. Not right? Hit ↶ Undo.`,
    voiceChanged: (c, transcript, inEdit) => `${[c.rewrote ? 'wrote the scene again' : null, c.added ? `added ${c.added}` : null, c.changed ? `changed ${c.changed}` : null, c.removed ? `removed ${c.removed}` : null].filter(Boolean).join(', ')} line${(c.added + c.changed + c.removed) === 1 ? '' : 's'}. I heard: “${transcript}”. ${inEdit ? 'Happy? Hit "Save my changes".' : 'Not right? Hit ↶ Undo.'}`,
    voiceDeleteAsk: (number) => `The voice agent wants to delete scene ${number}. Delete it?`,
    voiceDeleteKeep: 'Keep it',
    voiceDeleteConfirm: 'Yes, delete the scene',
    voiceMicBlocked: "I can't hear you — allow the microphone for this site in your browser, then try again.",
    voiceNothingHeard: "Didn't catch anything — try again and speak a little longer.",
    voiceTargetCursor: (number) => `Types into your edit of scene ${number}, where your cursor is`,
    voiceAddedToEdit: (count, transcript) => `Added ${count} line${count === 1 ? '' : 's'} to your edit (they glow). I heard: “${transcript}”. Happy? Hit "Save my changes".`,
    voiceDragHint: 'Drag me anywhere',
    voiceBlockedWhileBusy: 'Hang on — the AI is busy with this script.',
    sceneUndoButton: '↶ Undo',
    sceneRedoButton: '↷ Redo',
    sceneUndoHint: 'Take this scene back to how it was before',
    sceneRedoHint: 'Bring back what you just undid',
    sceneManageTitle: 'Add or remove scenes',
    sceneAddBeforeButton: '＋ Add a scene before',
    sceneAddAfterButton: '＋ Add a scene after',
    sceneDeleteButton: '🗑 Delete this scene',
    sceneDeleteConfirm: (number) => `Sure you want to delete scene ${number}? Its script is gone for good, and the scenes after it move up by one.`,
    sceneNewTitle: (number) => `New scene ${number}`,
    sceneNewIntExtLabel: 'Inside or outside?',
    sceneNewInt: 'INT (inside)',
    sceneNewExt: 'EXT (outside)',
    sceneNewLocationLabel: 'Place',
    sceneNewLocationPlaceholder: 'e.g. Temple courtyard',
    sceneNewTimeLabel: 'Time',
    sceneNewTimeOptions: { DAY: 'Day', NIGHT: 'Night', MORNING: 'Morning', EVENING: 'Evening' },
    sceneNewWhatLabel: 'What happens?',
    sceneNewWhatPlaceholder: "A line or two: who's there, what happens, how it ends",
    sceneNewMinutesLabel: 'Length (minutes)',
    sceneNewWriteAiButton: 'Add it & let AI write',
    sceneNewBlankButton: "Add blank (I'll write it)",
    sceneNewCancelButton: 'Cancel',
    sceneNewSavingLabel: 'Adding…',
    sceneNewNoteAfterChange: 'Heads up: the scene numbers after this one have shifted. If you already made a script breakdown or shoot schedule, check them again.',
    scriptEditHeadingLabel: 'Scene heading',
    scriptEditCharacterPlaceholder: 'CHARACTER',
    scriptEditParentheticalPlaceholder: '(acting note — optional)',
    scriptEditLinePlaceholder: 'Dialogue…',
    scriptEditActionPlaceholder: 'Action…',
    scriptEditActionShort: 'Action',
    scriptEditDialogueShort: 'Dialogue',
    scriptEditAddActionButton: 'Add an action line below',
    scriptEditAddDialogueButton: 'Add a dialogue line below',
    scriptEditRemoveButton: 'Remove this line',
    scriptEditSubmitNote: `Hit "Save my changes" — the AI cleans up spelling, grammar and language (say, English typed into the Hindi version), keeps your words and what happens, and updates the other language to match.`,
    scriptEditSubmitButton: 'Save my changes',
    scriptEditSubmittingLabel: 'Hang on, checking your scene…',
    draftSavedNote: 'Draft — your words are saved. The AI spelling / grammar check is still to come (Save my changes, or Save all changes at the end).',
    bgSavingNote: 'The AI is checking this scene in the background — you can keep working on other scenes.',
    bgSavingBusy: 'The AI is still checking this scene — open it again in a moment.',
    bgSaveFailed: 'The AI check of this scene did not finish; your words are safe as a draft. Try Save my changes again.',
    draftSaveFailed: 'Your last edit could not be saved as a draft. Try again.',
    saveAllButton: (n) => `💾 Save all changes (${n})`,
    saveAllRunning: (done, total) => `Checking ${done} of ${total} scenes in the background…`,
    saveAllNote: 'Your edits are already saved as drafts. This runs the AI spelling / grammar / language check on all of them in the background — keep working meanwhile.',
    scriptEditFixesTitle: 'What the AI fixed',
    scriptEditNoFixesNote: 'All good — nothing to fix.',
    aiMovieStageNotOpenYetNote: 'This step opens once you approve the one before it.',
    scriptScenesTitle: 'Scenes',
    scriptEpisodeScenesTitle: (n) => `Episode ${n} Scenes`,
    scriptSelectedSceneTitle: (number) => `Scene ${number}`,
    scriptAiWritingLabel: 'AI is writing… hang tight',
    aiMovieShortDuration: (minutes) => aiMovieDurationText(minutes, 'sec', 'min'),
    scriptThemeLight: '☀ Light',
    sceneMenuEdit: '✎ Edit scene',
    sceneMenuHeading: '🏷 Edit heading (INT/EXT, place, time)',
    sceneMenuDuplicate: '⧉ Duplicate scene',
    sceneMenuUp: '↑ Move up',
    sceneMenuDown: '↓ Move down',
    sceneMenuDelete: '🗑 Delete scene',
    sceneMenuMore: 'Scene options',
    sceneDragHint: 'Drag to move this scene. Right-click for more.',
    headingFormIntExt: 'INT / EXT',
    headingFormPlace: 'Place',
    headingFormTime: 'Time of day (DAY, NIGHT …)',
    headingFormSave: 'Save heading',
    headingClickHint: 'Click to change INT/EXT, place or time of day',
    sceneMultiButton: '＋ Add multiple scenes',
    sceneMultiTitle: 'Add multiple scenes',
    sceneMultiHint: 'Write what happens in each scene — one scene per paragraph (a blank line between), or number them 1. 2. 3. Each scene is written using ONLY what you wrote for it. INT/EXT, place and time are worked out for you and can be edited later.',
    sceneMultiPlaceholder: '1. The four friends reach the palace gate in the jeep.\n\n2. They find the gate locked; Rohan climbs the wall.\n\n3. …',
    sceneMultiWhereLabel: 'Where',
    sceneMultiWhere: { after: 'After the selected scene', before: 'Before the selected scene', end: 'At the end' },
    sceneMultiCount: (n) => (n === 0 ? 'No scene yet' : `${n} scene${n === 1 ? '' : 's'} found`),
    sceneMultiGo: (n) => `Create and write ${n} scene${n === 1 ? '' : 's'}`,
    sceneMultiPlanning: 'Reading your descriptions…',
    sceneMultiWorking: (i, n) => `Writing scene ${i} of ${n}…`,
    sceneImportButton: '📥 Import episodes from a Word file',
    sceneImportTitle: 'Import episodes from a Word file',
    sceneImportHint: 'Upload the finished screenplay as a Word (.docx) or text file. Tick the episodes to replace: their scenes and screenplay are swapped for the file\'s. A PDF cannot be read accurately for Odia — use the Word file. Nothing is lost: ↩ Undo this import brings the old version back.',
    sceneImportPick: 'Choose the Word file',
    sceneImportReading: 'Reading the file…',
    sceneImportEpisode: (e) => `Episode ${e.number}${e.title ? ` — ${e.title}` : ''}: ${e.sceneCount} scene${e.sceneCount === 1 ? '' : 's'}, ${e.minutes} min`,
    sceneImportNow: (n) => `(now ${n} scene${n === 1 ? '' : 's'})`,
    sceneImportMissing: '(this episode is not in the project — it will be skipped)',
    sceneImportGo: (n) => `Replace ${n} episode${n === 1 ? '' : 's'} with the file`,
    sceneImportDone: (n) => `Done — ${n} episode${n === 1 ? '' : 's'} replaced. Use Undo if it is not right.`,
    sceneImportUndo: '↩ Undo this import',
    sceneImportUndone: 'The earlier version is back.',
    sceneImportWarnSchedule: 'Scenes in the shoot schedule that no longer exist are removed from it.',
    sceneRenameButton: '🔁 Rename a character everywhere',
    sceneRenameTitle: 'Rename a character in the whole script',
    sceneRenameHint: 'Changes the name in every scene: who speaks, and the name inside action lines, dialogue and acting notes. Only the whole name changes (SULA, not SULATA). Each scene is saved as a new version, so ↶ Undo works.',
    sceneRenameFrom: 'Old name',
    sceneRenameTo: 'New name',
    sceneRenameCheck: 'Check',
    sceneRenameFound: (r) => (r.scenes === 0 && r.outlineLines === 0 ? 'This name was not found in the script.' : `Found in ${r.scenes} scene${r.scenes === 1 ? '' : 's'}: ${r.speakerLines} speaking line${r.speakerLines === 1 ? '' : 's'}, ${r.mentions} mention${r.mentions === 1 ? '' : 's'} in the words, ${r.outlineLines} in the scene outline.`),
    sceneRenameGo: 'Rename everywhere',
    sceneRenameDone: (r, to) => `Done — the name is now ${to} in ${r.scenes} scene${r.scenes === 1 ? '' : 's'}. (The Characters sheet and casting keep the old name until you change it there.)`,
    editModeOn: '✏ Edit mode',
    scriptToolbarLang: 'en',
    pageZoomLabel: 'Page zoom',
    pageZoomOut: 'Smaller page',
    pageZoomIn: 'Bigger page',
    pageZoomReset: 'Back to 100%',
    editSaveFirst: 'Save or cancel the scene you are editing first.',
    editModeOff: '✕ Exit edit mode',
    editModeHint: 'Edit mode — full screen. Press Esc or ✕ to leave.',
    episodeRenameButton: 'Rename',
    episodeRenameSave: 'Save name',
    episodeRenameCancel: 'Cancel',
    episodeRenameLabel: 'Episode name',
    scriptThemeDark: '☾ Dark',
    aiMovieBeatNarrationNote: "Writes one continuous narrator voice-over that runs through every scene of this beat, in order. Any dialogue you've already got stays as it is.",
    aiMovieBeatNarrationPlaceholder: 'Tell me what the narration should say for this beat, e.g. "Narrator explains how war and pollution emptied Earth, people left for colonies, and only the gods and temples remained."',
    aiMovieBeatNarrationSubmitButton: 'Write narration',
    aiMovieBeatNarrationProgress: (scene, total) => `Writing narration — scene ${scene} of ${total}…`,
    aiMovieBeatNarrationSceneError: (scene, message) => `Scene ${scene}: ${message}`,
    aiMovieDialogueSubmitButton: 'Write dialogue',
    aiMovieWritingDialogueLabel: 'Writing…',
    aiMovieNoDialogueNeededNote: "This scene doesn't need any dialogue.",
    formatQuestion: "So what're we making — a film, a web series, or a vertical drama?",
    filmOption: 'Film',
    seriesOption: 'Web Series',
    verticalDramaOption: 'Vertical Drama',
    episodeCountLabel: 'How many episodes?',
    episodeMinutesLabel: 'Minutes per episode',
    runtimeMinutesLabel: 'Total runtime (minutes)',
    buildPitchDeck: 'Build pitch deck',
    buildingPitchDeck: 'Hang on, building your pitch deck…',
    cancel: 'Cancel',
    storyHeading: 'Story',
    premise: 'Synopsis',
    toneGenre: 'Tone / Genre',
    targetAudience: "Who it's for",
    highlightsHeading: 'What makes it special',
    sponsorshipAngleHeading: 'Sponsorship angle',
    majorCharactersHeading: 'Main characters',
    emotionalCoreLabel: 'Emotional heart',
    conflictLabel: 'Conflict',
    exportAsPdf: 'Download presentation',
    formatFilm: 'FEATURE FILM',
    formatSeries: (count, minutes) => `WEB SERIES · ${count} EPISODES × ${minutes} MIN EACH`,
    formatVertical: (count, minutes) => `VERTICAL DRAMA · ${count} EPISODES × ${minutes} MIN EACH`,
    formatFilmMinutes: (minutes) => `${minutes} MIN`,
    formatChangeButton: '✎ Change format / length',
    formatEditorHeading: 'Change format or length',
    formatEditorIntro: "Just the length? I'll update it right here. Switching film ↔ series (or a different number of episodes)? I'll make a separate copy so this one stays safe.",
    formatTypeFilm: '🎬 Film',
    formatTypeSeries: '📺 Web series',
    formatTypeVertical: '📱 Vertical drama',
    formatRuntimeLabel: 'Film length (minutes)',
    formatEpisodeCountLabel: 'Number of episodes',
    formatEpisodeMinutesLabel: 'Minutes per episode',
    formatSaveButton: 'Save',
    formatMakeCopyButton: 'Make a new copy',
    formatSaving: 'Saving…',
    formatCopying: 'Making the copy — writing the new episode list, hang on bro…',
    formatInvalid: "Those numbers don't look right — check the length and episodes.",
    formatCopyConfirm: (title) => `This makes a NEW project "${title}" with the same idea, story and characters. Structure → screenplay get built again for the new format. This project stays exactly as it is. Go ahead?`,
    formatCopyDone: 'Done! You are now in the new copy.',
    formatUpdatedNote: 'Length updated. Nothing is rewritten yet — pick where the AI should re-plan from to fit the new length:',
    formatReplanStructure: 'Re-plan from Structure',
    formatReplanBitSheet: 'Re-plan from Bit sheet',
    formatReplanSceneList: 'Re-plan from Scene list',
    formatReplanLater: "I'll do it later",
    formatReplanConfirm: "Heads up: everything after this stage gets rebuilt — including the screenplay written so far for this project. Go ahead?",
    episodeBreakdown: 'Episode by episode',
    episodeLabel: 'Episode',
    hookLabel: 'Hook',
    genericError: 'Oops, something went wrong. Give it a sec and try again.',
    longRequestConnectionLost: 'The connection broke before the answer came back (a long job on a phone can do that). The server may still have made your project — open YOUR PROJECTS in the menu and look before you try again. Your text is still in the box.',
    breakdownTimedOutError: "This script is taking way longer than usual to analyze. It's probably still running in the background — check back in a few minutes, or refresh the page.",
    screenplayUploadedToast: 'Screenplay uploaded! Now hit "Break down the script" below to get the breakdown (characters, props, locations and more).',
    missingCharacterNamePlaceholder: 'Missed a character? Type their name…',
    addMissingCharacterButton: 'Add character',
    addingCharacterLabel: 'Adding…',
    ageLabel: 'Age',
    genderMaleLabel: 'Male',
    genderFemaleLabel: 'Female',
    languageNames: { or: 'Odia', hi: 'Hindi', en: 'English' },
    actionLanguageLabel: 'Action lines',
    languageChangeButton: '🌐 Change language',
    languageChangeTitle: 'Change the language',
    languageDialogueLabel: 'Dialogue in',
    languageActionLabel: 'Action lines in',
    languageScopeLabel: 'Do it for',
    languageScopeScene: (number) => `Just scene ${number}`,
    languageScopeEpisode: 'This whole episode',
    languageScopeAll: 'The whole screenplay',
    languageChangeNote: "Same story, same lines — the AI just says it naturally in the language you pick. Each scene is saved as a new version, so ↶ Undo brings the old one back.",
    languageChangeStartButton: 'Change it',
    languageChangeConfirm: (scope, dialogue, action) => `${scope}: dialogue in ${dialogue}, action lines in ${action}. Every written scene there gets rewritten (each one can be undone on its own). Go ahead?`,
    languageChangeRunning: (done, total) => `Changing the language… ${done} / ${total} scenes`,
    languageChangeDone: (count) => (count === 0 ? 'Nothing to change — it was already in those languages.' : `Done! ${count} scene${count === 1 ? '' : 's'} rewritten. Not happy with one? ↶ Undo on that scene.`),
    languageChangeDoneWithFailures: (count, failed) => `${count} scene${count === 1 ? '' : 's'} rewritten, but ${failed} didn't go through — try those again.`,
    languageChangeWhileEditingNote: 'Save or cancel your edit first, then change the language.',
    breakdownLocationEnPlaceholder: 'Location (in English)',
    breakdownNotesEnPlaceholder: 'Notes (in English)',
    breakdownLabelPlaceholder: 'Name',
    clapboardYearPlaceholder: 'YYYY',
    unspecifiedLabel: 'Not set',
    directorOverviewHeading: 'How production is going',
    directorOverviewCastLabel: 'Cast',
    directorOverviewLocationsLabel: 'Locations',
    directorOverviewCrewLabel: 'Crew',
    directorOverviewScenesLabel: 'Shoot progress',
    directorOverviewAllCastFinalized: 'Every character is cast — nothing left!',
    directorOverviewPendingCastNote: 'Still need casting:',
    directorOverviewAllLocationsFinalized: 'Every location is locked in — nothing left!',
    directorOverviewPendingLocationsNote: 'Still need confirming:',
    directorOverviewNoCrewNote: 'No crew added yet.',
    shotLabel: 'Shot',
    pendingLabel: 'Not yet',
    showDetailsButton: 'Show scene-by-scene',
    hideDetailsButton: 'Hide scene-by-scene',
    loadingOverviewLabel: 'Loading production status…',
    findMissingCharactersButton: 'Find missed characters',
    findingMissingCharactersLabel: 'Scanning the script…',
    findMissingCharactersHint: "Goes through the whole script again carefully and adds any character who's on screen but missing from this list — including ones who don't speak. It never removes or changes what's already here. Unnamed extras/crowds are left out.",
    foundMissingCharactersLabel: 'Found and added',
    noMissingCharactersFoundLabel: 'No one missing — the cast list already has everyone who shows up on screen.',
    classifyCastCategoriesButton: 'Sort the cast',
    classifyingCastCategoriesLabel: 'Sorting…',
    classifyCastCategoriesHint: 'Goes through the whole script and sorts every character into groups: Lead, Sidekick, Extra/Junior (all speaking roles, by how much they matter to the story), or non-speaking (there but silent, or only ever heard).',
    castCategorySpeakingLabel: 'Speaking / Lead artists',
    castCategoryActionOnlyLabel: 'Action only (no dialogue)',
    castCategoryOffScreenLabel: 'Off-screen / Voice only (not called on set)',
    castCategoryUnclassifiedLabel: 'Not sorted yet',
    castTierLeadLabel: 'Leads',
    castTierSidekickLabel: 'Sidekicks',
    castTierExtraLabel: 'Extras / Junior artists',
    castTierNonSpeakingLabel: 'Non-speaking characters',
    classifyEpisodeNumbersButton: 'Tag episode numbers',
    classifyingEpisodeNumbersLabel: 'Tagging episodes…',
    classifyEpisodeNumbersHint: 'Goes through the whole script and notes which episode(s) every character, location, prop, costume and art-department item shows up in.',
    episodeNumbersPrefix: 'Ep',
    juniorArtistCoordinatorHeading: 'Junior artist coordinator',
    juniorArtistCoordinatorHint: 'Add just ONE coordinator here and every Extra/Junior character below counts as cast — no need to cast each one separately.',
    approveButton: 'Approve',
    requestChangesButton: 'Ask AI to change it',
    approvedBadge: '✅ Approved',
    changesRequestedBadge: 'Changed based on your note:',
    feedbackPlaceholder: 'What should I change? e.g. "Make the tone darker" or "The target audience should be younger"',
    submitFeedback: 'Go — rewrite it',
    submittingFeedback: 'Rewriting…',
    generateThreeAct: 'Build the three-act structure',
    generatingThreeAct: 'Hang on, building the three-act structure…',
    threeActHeading: 'Three-act structure',
    controllingIdeaLabel: 'Theme:',
    structureModelLabel: 'Structure:',
    structureModelNames: {
      three_act: 'Three-act',
      five_act: 'Five-act',
      heros_journey: "Hero's journey",
      kishotenketsu: 'Kishōtenketsu (four parts, with a twist)',
      non_linear: 'Non-linear',
      ensemble: 'Ensemble (several leads)',
      real_time: 'Real-time',
    },
    setupLabel: 'Act 1: Setup',
    confrontationLabel: 'Act 2: Confrontation',
    resolutionLabel: 'Act 3: Resolution',
    lockButton: 'Lock the structure',
    lockedBadge: '🔒 Locked',
    structureFeedbackPlaceholder: 'What should change? e.g. "Add a twist in Act 2" or "The ending feels rushed"',
    versionHistoryHeading: 'Older versions',
    versionLabel: 'Version',
    statusPending: 'Waiting on you',
    statusLocked: 'Locked',
    statusChangesRequested: 'You asked for changes',
    viewButton: 'Show',
    hideButton: 'Hide',
    feedbackGivenLabel: 'Your note:',
    episodeStructuresHeading: 'Three-act breakdown, episode by episode',
    generateSceneList: 'Make the scene one-liners',
    generatingSceneList: 'Hang on, making the scene list…',
    sceneListHeading: 'Scene-by-scene one-liners',
    screenplayStageHeading: 'Screenplay',
    sceneLabel: 'Scene',
    intExtLabel: 'INT/EXT',
    locationLabel: 'Location',
    descriptionLabel: 'What happens',
    movingScenesToDayLabel: 'Moving these scenes to Day',
    affectedScenesHeading: 'Scenes this touches:',
    dayLabel: 'DAY',
    nightLabel: 'NIGHT',
    approveSceneListButton: 'Approve scene list',
    sceneListApprovedBadge: '✅ Scene list approved',
    sceneListFeedbackPlaceholder: 'What should change? e.g. "Scene 4 needs more tension" or "Merge scenes 2 and 3"',
    approxMinutesUnit: (minutes) => `~${aiMovieDurationText(minutes, 'sec', 'min')}`,
    totalRuntimeLabel: (total, target) => `Roughly ${aiMovieDurationText(total, 'sec', 'min')} in all (aiming for ${aiMovieDurationText(target, 'sec', 'min')})`,
    runtimeMismatchNote: 'This is off from the target length — hit "Ask AI to change it" below to ask for more or fewer scenes.',
    writeSceneButton: 'Write this scene',
    generatingScreenplayScene: 'Hang on, writing the scene…',
    screenplayCharactersLabel: 'Characters',
    dialogueLanguageEnglish: 'Dialogue: English',
    dialogueLanguageOdia: 'Dialogue: Odia',
    dialogueLanguageHindi: 'Dialogue: Hindi',
    floatingAgentTitle: 'Auto Screenplay Agent',
    aduHello: "Hey bro! Adu's here 👋 Tap me to start an auto screenplay.",
    aduBye: 'Bye bro! Type "activate adu" to call me back.',
    floatingAgentConceptPlaceholder: "What's your story, bro? e.g. \"A daughter-in-law and her mother-in-law are forced to run the household together after the son goes abroad for work.\"",
    floatingAgentStartButton: "Let's go",
    floatingAgentStarting: 'Getting going…',
    floatingAgentStageLabel: 'Stage',
    floatingAgentStageNames: {
      starting: 'Getting started',
      storylines: 'Coming up with storylines',
      'pitch-deck': 'Writing the pitch deck',
      'character-sheet': 'Building the characters',
      'three-act': 'Shaping the story',
      'bit-sheet': 'Breaking it into beats',
      'scene-list': 'Writing the scene list',
      screenplay: 'Writing the screenplay',
      'sequence-review': 'Script editor going through the screenplay, sequence by sequence',
      'quality-pass': 'Final check — hunting for repeats',
      'language-check': 'Final language check — grammar and natural dialogue',
      'story-brain': 'Story Brain is designing the story',
      'story-bible': 'Story Bible — your turn to approve',
      'story-bible-approved': 'Story Bible approved',
      done: 'All done!',
    },
    floatingAgentStatusAwaiting: 'Waiting on you',
    floatingAgentStatusApproved: 'Approved',
    bibleReadyLabel: "Your Story Bible's ready. Give it a read, then approve it or drop a note.",
    bibleCriticsPassed: 'The critics gave it a pass',
    bibleCriticsNeedInput: "Not every critic gave it an 8 yet — check the open problems",
    bibleCriticDoctor: 'Story doctor',
    bibleCriticAudience: 'Audience',
    bibleCriticCulture: 'Culture',
    bibleQuestionLabel: 'The question that keeps people hooked',
    bibleOpeningLabel: 'The opening and the hook it ends on',
    bibleClimaxLabel: 'Climax',
    bibleFinalImageLabel: 'Last shot',
    bibleEpisodeHooksLabel: 'How each episode ends',
    bibleSequenceHooksLabel: 'How each sequence ends',
    bibleOpenProblemsLabel: (count) => `Stuff the critics still flag (${count})`,
    bibleOpenFullButton: 'Open the full Story Bible',
    bibleApproveButton: 'Approve',
    bibleNotePlaceholder: 'Your note — what should change? e.g. "Keep the grandmother alive" or "The climax needs a bigger twist"',
    bibleSendNoteButton: 'Fix it with my note',
    bibleSending: 'Sending…',
    bibleApprovedLabel: 'Approved — writing the script from this Story Bible now.',
    floatingAgentSecondsSuffix: 's',
    floatingAgentFilmMinutesLabel: 'How long? (minutes)',
    floatingAgentStatusWorking: 'On it',
    floatingAgentStatusStopped: 'Stopped',
    floatingAgentTimelineTitle: 'Stages',
    floatingAgentNotesTitle: 'What the agents said',
    floatingAgentOpenProjectButton: 'Open it in the Movie screen',
    floatingAgentDoneLabel: 'Bro, your screenplay is ready!',
    floatingAgentDownloadButton: 'Download screenplay',
    floatingAgentTranslateDownloadButton: 'Translate & download',
    floatingAgentFormatPdf: 'PDF',
    floatingAgentFormatWord: 'Word (.docx)',
    floatingAgentNewRunButton: 'Start fresh',
    floatingAgentResumeButton: 'Pick up where it broke',
    floatingAgentResuming: 'Picking up again…',
    screenplayFeedbackPlaceholder: 'What should change, bro? e.g. "make the dialogue punchier" or "add a quiet moment before she leaves"',
    screenplayCompleteBanner: '🎬 Full screenplay draft done! The locked structure and the final screenplay are ready to move on to the next stage.',
    screenplayProgressLabel: (drafted, total) => `${drafted} of ${total} scenes written so far`,
    productionHeading: 'Production Management',
    scriptBreakdownHeading: 'Script Breakdown',
    autoBackfillInProgressNote: "Updating cast tiers and episode numbers in the background — could take a few minutes. This page refreshes by itself when it's done, nothing to click.",
    autoBackfillRetryingNote: "The last background update didn't work — trying again on its own now. This page refreshes once it goes through.",
    generateBreakdownButton: 'Break down the script',
    cancelBreakdownButton: 'Cancel & try again',
    generatingBreakdownLabel: 'Hang on, going through the script…',
    generateAdSheetButton: 'Make the AD scene breakdown sheet',
    generatingAdSheetLabel: 'Making the AD sheet…',
    downloadAdSheetLabel: 'Download AD scene breakdown sheet',
    artistListHeading: 'Artist list (cast)',
    locationListHeading: 'Location list',
    propsHeading: 'Props list',
    costumesHeading: 'Costume changes',
    artHeading: 'Art department notes',
    propsAndArtHeading: 'Props & art department notes',
    costumeRecommendationsHeading: 'How many costumes you need',
    generateCostumeRecommendationsButton: 'Work out costume counts',
    generatingCostumeRecommendationsLabel: 'Going through the scenes…',
    costumeApprovedBadge: '✅ Approved — locked',
    regenerateCostumeRecommendationButton: 'Redo it',
    editCostumeSetsButton: 'Add / remove costumes',
    removeCostumeSetButton: 'Remove',
    addCostumeSetButton: 'Add one more',
    approveCostumeButton: 'Approve',
    costumeSetCategoryPlaceholder: 'Costume type (e.g. office wear)',
    costumeSetQuantityPlaceholder: 'How many',
    costumeSetReasonPlaceholder: 'Why? (optional)',
    costumeRecommendationsNeedsAdSheetHint: 'Make the AD scene breakdown sheet first — this needs it to know which scenes each character is in.',
    downloadLabel: 'Download',
    downloadFormatPdf: 'PDF',
    downloadFormatExcel: 'Excel',
    downloadFormatPpt: 'PowerPoint',
    pitchDeckDownloadHint: 'Make the characters first to unlock the presentation download — their details go into it.',
    scenesLabel: 'scenes',
    approveBreakdownButton: 'Approve',
    breakdownApprovedBadge: '✅ Script breakdown locked in',
    breakdownFeedbackPlaceholder: 'What should I change? e.g. "Add the temple courtyard as a separate location" or "List the wedding saree under costumes too"',
    reviseBreakdownPlaceholder: 'What should I change in the breakdown?',
    reanalyzeButton: 'Check it again',
    reanalyzingLabel: 'Hang on, checking it again…',
    editButton: 'Edit',
    expandAllButton: 'Open all',
    collapseAllButton: 'Close all',
    addItemButton: '+ Add item',
    removeItemButton: 'Remove',
    saveChangesButton: 'Save my changes',
    savingChangesLabel: 'Saving…',
    cancelEditButton: 'Cancel',
    sceneCountLabel: 'How many scenes',
    tentativeScheduleDateLabel: 'Roughly when does the shoot start?',
    scheduleTargetDaysLabel: 'How many days should the shoot run?',
    scheduleSetupIntro: 'Before I build the shoot schedule, tell me a rough start date and how many days you want it to cover.',
    scheduleSpecialInstructionsLabel: 'Want the schedule done a certain way? (optional)',
    scheduleSpecialInstructionsPlaceholder: 'e.g. "Shoot linearly by location. 5 days, 6am-11am each day, but the last day should be a full night shoot at the restaurant/pub."',
    waitingOnProductionManagerNotice: 'Waiting on the Production Manager to make the shoot schedule.',
    waitingOnProductionManagerImportNotice: 'Waiting for the script to be brought in and broken down.',
    productionUploadTitle: 'Upload the screenplay',
    productionUploadIntro: 'Bring the screenplay in from a file — PDF, Word, Excel, Final Draft, Scrite or text. Anything the file holds that is a scene is read; you can then break the script down. Uploading again later replaces it with the newer one (the cast you assigned is kept).',
    productionUploadButton: 'Choose a screenplay file',
    productionUploadWorking: 'Reading the screenplay…',
    productionUploadFormats: 'Works with PDF, Word (.docx, .doc), Excel (.xlsx), Final Draft (.fdx), Scrite (.scrite), Fountain and text files.',
    availabilityFormIntro: "Before I build the shoot schedule, give me a rough idea of when your main characters (artists) and locations are free. Anything you don't know yet, just mark \"unknown\" — I'll estimate it.",
    characterAvailabilityHeading: 'When are the artists free?',
    locationAvailabilityHeading: 'When are the locations free?',
    availableDatesPlaceholder: 'e.g. Free all of March, except weekends',
    unknownEstimateLabel: "Not sure — you estimate it",
    generateScheduleButton: 'Make the shoot schedule',
    generatingScheduleLabel: 'Hang on, building the shoot schedule…',
    shootScheduleHeading: 'Shoot Schedule',
    shootDayLabel: 'Day',
    conflictsHeading: 'Clashes to sort out',
    castCalledLabel: 'Cast needed',
    shootDayCompletedLabel: 'Done',
    dayMasterBreakdownLabel: 'Day Breakdown — Master',
    dayArtistBreakdownLabel: 'Artist Breakdown',
    dayLocationBreakdownLabel: 'Location Breakdown',
    dayCostumeBreakdownLabel: 'Costume Breakdown',
    dayPropertiesBreakdownLabel: 'Props Breakdown',
    dayCallSheetLabel: 'Call Sheet',
    costumeLabel: 'Costume',
    propertiesLabel: 'Props',
    adRemarkLabel: 'AD note',
    editSceneButton: 'Edit',
    saveButton: 'Save',
    savingLabel: 'Saving…',
    uploadHandwrittenNoteButton: 'Upload a handwritten note (photo)',
    interpretingHandwrittenNoteLabel: 'Reading the photo…',
    handwrittenNoteHint: "Snap or upload a photo of a handwritten note (props, costume notes, remarks) — I'll read it and show you first, nothing changes till you say OK.",
    couldNotPlaceLabel: "Couldn't figure out where this goes — add it yourself",
    confirmApplyButton: 'Looks good, apply it',
    applyingLabel: 'Applying…',
    markDayShotButton: 'Mark this day as shot',
    confirmShotScenesButton: 'Confirm shot scenes',
    completionNotePlaceholder: 'Untick any scene that didn\'t actually get done, and add a note if it helps (e.g. "rained in the afternoon, milkman scene needs a reshoot"). Unticked scenes move to the next schedule on their own.',
    recordingShotDayLabel: 'Saving the day…',
    dayCompletionReportIntro: "Tell me what actually happened today, in your own words — use the real script scene numbers, just like on your paper sheet.",
    dayCompletionReportPlaceholder: 'e.g. "Completed Episode 1 scenes 1-6 and Episode 3 1A-1B. Could not get to the maid interviews (2A) or Episode 2 7-9 — pushed to another day."',
    interpretReportButton: 'Read my report',
    parsingDayCompletionLabel: 'Reading your report…',
    interpretedAsHeading: "Here's what I got — check it before you confirm:",
    completedLabel: 'Done',
    movesToNextDayLabel: 'Not done, moving to the next day',
    noneLabel: 'none',
    reviewCheckboxesNote: "I've ticked the scene boxes above to match this — if anything looks off, fix it by hand before you confirm.",
    extraScenesReportIntro: 'Shot any extra scenes today, ahead of schedule?',
    extraScenesReportPlaceholder: 'e.g. "Also shot Episode 4 scene 12 and 13 while we were at that location."',
    extraScenesFoundHeading: 'Found some extra scenes — check them before you confirm:',
    prepareNextDaysButton: 'Plan the next days',
    preparingNextDaysLabel: 'Hang on, planning…',
    prepareNextDaysFeedback: 'Reflow the remaining unscheduled scenes across the remaining shoot days now that the most recently recorded day is complete — keep already-completed days untouched.',
    artistScheduleHeading: 'Artist by artist',
    artistStatusWrappedLabel: 'Wrapped',
    artistStatusPendingLabel: 'Still to go',
    artistStatusInProgressLabel: 'Shooting now',
    totalDaysLabel: 'Total days',
    approveScheduleButton: 'Approve',
    scheduleApprovedBadge: '✅ Shoot schedule locked in',
    scheduleFeedbackPlaceholder: 'What should I change? e.g. "Group all the temple scenes together" or "Kamini is only free on weekends, plan around that"',
    generateCharacterSheetButton: 'Build the characters',
    generatingCharacterSheetLabel: 'Hang on, building the characters…',
    characterSheetHeading: 'Character Sheet',
    castingPptButton: '🎬 Download Casting PPT (photo placeholders for each character)',
    approveCharacterSheetButton: 'Approve',
    characterSheetApprovedBadge: '✅ Characters locked in',
    characterSheetFeedbackPlaceholder: 'What should I change? e.g. "Give the antagonist a stronger reason to believe he\'s right" or "Deepen the daughter\'s inner conflict"',
    archetypeLabel: 'Archetype',
    wantLabel: 'What they want',
    needLabel: 'What they really need',
    flawLabel: 'Flaw',
    virtuesLabel: 'Good sides',
    innerConflictLabel: 'Fight inside',
    outerConflictLabel: 'Fight outside',
    arcLabel: 'Arc',
    introductionBeatLabel: 'First appearance',
    heroLoglineLabel: "Their own story (as its hero)",
    archetypeLabels: {
      hero: 'Hero',
      mentor: 'Mentor',
      threshold_guardian: 'Threshold Guardian',
      herald: 'Herald',
      shapeshifter: 'Shapeshifter',
      shadow: 'Shadow',
      ally: 'Ally',
      trickster: 'Trickster',
      skeptic: 'Skeptic',
      community: 'Community',
    },
    generateBitSheet: 'Make the bit sheet',
    generatingBitSheet: 'Hang on, making the bit sheet…',
    bitSheetHeading: 'Bit Sheet (Plot Points)',
    approveBitSheetButton: 'Approve',
    bitSheetApprovedBadge: '✅ Bit sheet locked in',
    bitSheetFeedbackPlaceholder: 'What should I change? e.g. "Add a bit where she discovers the letter" or "The midpoint needs more stakes"',
    bitTypeLabels: {
      opening_image: 'Opening Image',
      theme_stated: 'Theme Stated',
      catalyst: 'Catalyst',
      reveal: 'Reveal',
      plot_point_1: 'Plot Point 1',
      midpoint: 'Midpoint',
      setback: 'Setback',
      all_is_lost: 'All Is Lost',
      plot_point_2: 'Plot Point 2',
      crisis: 'Crisis',
      climax: 'Climax',
      realization: 'Realization',
      turning_point: 'Turning Point',
      resolution_beat: 'Resolution Beat',
      final_image: 'Final Image',
    },
    scenePurposeLabels: {
      plot_advancing: 'Plot',
      character_revealing: 'Character',
    },
    sceneTurnLabel: 'Turn',
  },
  or: {
    heading: 'ଫିଲ୍ମ ବନେଇବା ଆପ୍',
    loginWelcomeHeading: 'ଆରେ ଭାଇ, ସ୍ୱାଗତ! ଲଗ୍ ଇନ୍ କର, ଚାଲ ସୁଟିଂ ଆଡ଼କୁ ଯିବା।',
    openMenuLabel: 'ମେନୁ ଖୋଲ',
    closeMenuLabel: 'ମେନୁ ବନ୍ଦ କର',
    usernameLabel: 'ୟୁଜରନେମ୍',
    passwordLabel: 'ପାସୱାର୍ଡ',
    loginButton: 'ଲଗ୍ ଇନ୍ କର 👋',
    loggingInLabel: 'ଟିକେ ରହ, ଖୋଲୁଛି…',
    logoutButton: 'ଲଗ୍ ଆଉଟ୍ କର',
    manageUsersButton: 'ଟିମ୍ ଆଉ ଲଗ୍ ଇନ୍',
    assignProjectPlaceholder: 'ପ୍ରୋଜେକ୍ଟ ବାଛ…',
    roleAdmin: 'ଆଡମିନ୍',
    roleDirector: 'ଡାଇରେକ୍ଟର',
    roleProductionManager: 'ପ୍ରଡକ୍ସନ୍ ମ୍ୟାନେଜର୍',
    roleProductionOnly: 'ଖାଲି ପ୍ରଡକ୍ସନ୍',
    roleScreenplayWriter: 'ଗପ ଓ ସ୍କ୍ରିନ୍‌ପ୍ଲେ ରାଇଟର୍ (ତୁମେ ଦେଇଥିବା ଗୋଟିଏ ପ୍ରୋଜେକ୍ଟ: ଗପ, ସ୍କ୍ରିନ୍‌ପ୍ଲେ ଓ ଡାଇଲଗ୍)',
    roleIndependentWriter: 'ସ୍ୱାଧୀନ ଲେଖକ (ପ୍ରୋଜେକ୍ଟ ଦିଆଯାଏ ନାହିଁ — ସେ ନିଜ ପ୍ରୋଜେକ୍ଟ ନିଜେ ବନାଏ)',
    writerLastWorked: (when, where) => `ଶେଷ କାମ ${when}${where ? ` — ${where}` : ''}`,
    writerNeverWorked: 'ଏପର୍ଯ୍ୟନ୍ତ ଖୋଲିନି',
    workDetailsButton: '📋 କାମର ବିବରଣୀ',
    workDetailsNone: 'ଏପର୍ଯ୍ୟନ୍ତ କିଛି କାମ ରେକର୍ଡ ହୋଇନାହିଁ (ଏହା ଯୋଡ଼ାଗଲା ଦିନରୁ ରେକର୍ଡ ଆରମ୍ଭ)।',
    workDetailsNote: 'ଏହା ଯୋଡ଼ାଗଲା ଦିନରୁ ରେକର୍ଡ ହୋଇଛି; ପୂର୍ବର କାମ ଏଥିରେ ନାହିଁ।',
    workEpisode: (i) => (i === null || i === undefined ? 'ସମ୍ପୂର୍ଣ୍ଣ ସ୍କ୍ରିପ୍ଟ / ଫିଲ୍ମ' : `ଏପିସୋଡ୍ ${i + 1}`),
    workEpisodeLine: (e) => `${e.scenes} ଦୃଶ୍ୟରେ ${e.changes} ବଦଳ, ${e.opens} ଥର ଖୋଲିଛି`,
    workFirstLast: (a, b) => `ପ୍ରଥମ ${a} · ଶେଷ ${b}`,
    workActions: { write: 'ଦୃଶ୍ୟ ଲେଖିଲା (AI)', edit: 'ଦୃଶ୍ୟ ବଦଳାଇଲା', changes: 'AI ଠାରୁ ବଦଳ ମାଗିଲା', undo: 'undo', redo: 'redo', voice: 'କହି ଦୃଶ୍ୟ ଲେଖିଲା', add: 'ଦୃଶ୍ୟ ଯୋଡ଼ିଲା', delete: 'ଦୃଶ୍ୟ ହଟାଇଲା', move: 'ଦୃଶ୍ୟ ଘୁଞ୍ଚାଇଲା', heading: 'ଦୃଶ୍ୟ ହେଡିଂ ବଦଳାଇଲା', duplicate: 'ଦୃଶ୍ୟ କପି କଲା', rename: 'ଚରିତ୍ର ନାମ ବଦଳାଇଲା', convert: 'ଭାଷା ବଦଳାଇଲା', open: 'ଖୋଲିଲା', tag: 'ଦୃଶ୍ୟରେ ନିଶାଣ ଲଗାଇଲା', tagdone: 'ଦୃଶ୍ୟ ହୋଇଗଲା ବୋଲି ଚିହ୍ନାଇଲା' },
    workRecent: 'ଶେଷ କାମଗୁଡ଼ିକ',
    reviewTitle: (i) => (i === null || i === undefined ? '🕘 ବଦଳ ସମୀକ୍ଷା — ସମ୍ପୂର୍ଣ୍ଣ ସ୍କ୍ରିପ୍ଟ' : `🕘 ବଦଳ ସମୀକ୍ଷା — ଏପିସୋଡ୍ ${i + 1}`),
    historyEpisodeLine: (e) => `${e.sceneCount} ମଧ୍ୟରୁ ${e.changedScenes} ଦୃଶ୍ୟରେ ${e.totalChanges} ବଦଳ`,
    historyNever: 'ପ୍ରଥମ ଥର ଲେଖିବା ପରେ କୌଣସି ଦୃଶ୍ୟ ବଦଳିନି',
    historySceneLine: (s) => (s.changes === 0 ? 'ବଦଳିନି' : `${s.changes} ବଦଳ, ଶେଷ ${new Date(s.lastAt).toLocaleString()}`),
    historySource: { ai: 'AI ଦ୍ୱାରା ତିଆରି', edited: 'ହାତରେ ବଦଳାଯାଇଛି', imported: 'ଫାଇଲରୁ ଆମଦାନି' },
    historyBy: (who) => (who ? ` — ${who}` : ''),
    reviewPeople: (people) => `ବଦଳ କରିଛନ୍ତି: ${people.map((p) => `${p.label} ${p.changes}`).join(', ')}`,
    historyVersion: (n, at, source) => `ସଂସ୍କରଣ ${n} — ${at} — ${source}`,
    newUserMissingFields: (fields) => `ଟିକେ ରହ, ଏଗୁଡ଼ା ଭରିବା ବାକି: ${fields}।`,
    newUserNeedsProject: 'ଏ ଲଗ୍ ଇନ୍ କେଉଁ ପ୍ରୋଜେକ୍ଟ ଖୋଲିବ ବାଛ (ନହେଲେ "ଖାଲି ପ୍ରଡକ୍ସନ୍" ବାଛ — ସେଥିରେ ପ୍ରୋଜେକ୍ଟ ଲାଗେନି)।',
    emptyGreeting: 'ଭାଇ, ତୋ ଆଇଡିଆ ଏଠି ଲେଖ — ଦେଖିବା କେଉଁଆଡ଼େ ଯାଉଛି!',
    newIdeaButton: 'ନୂଆ ଆଇଡିଆ ଅଛି?',
    regeneratePlaceholder: 'Enter ଦବା, 2ଟା ନୂଆ ଅପ୍ସନ୍ ପାଇବୁ — ନହେଲେ ଆଗେ ନୋଟ୍ ଲେଖ',
    lockedBadgeLabel: 'ଲକ୍ ହେଇଗଲା',
    sidebarHistoryLabel: 'ତୋ ପ୍ରୋଜେକ୍ଟ',
    sidebarHistoryNote: 'ତୁ ଯାହା ସେଭ୍ କରିଛୁ — ଖୋଲିବାକୁ ଗୋଟେ ଟିପ।',
    sidebarNewProject: 'ନୂଆ ପ୍ରୋଜେକ୍ଟ',
    renameProjectPrompt: 'ଏ ପ୍ରୋଜେକ୍ଟର ନୂଆ ନାଁ କ\'ଣ ଦେବୁ?',
    renameIconTitle: 'ନାଁ ବଦଳା',
    agentsSectionTitle: 'ଏଜେଣ୍ଟ',
    masterProjectListLabel: 'ସବୁ ପ୍ରୋଜେକ୍ଟ',
    storyAgentLabel: 'ଗପ ଆଉ ସ୍କ୍ରିନପ୍ଲେ',
    productionAgentLabel: 'ପ୍ରଡକ୍ସନ୍ ମ୍ୟାନେଜମେଣ୍ଟ',
    masterProjectListHeading: 'ତୋ ସବୁ ପ୍ରୋଜେକ୍ଟ',
    loadingLabel: 'ଲୋଡ୍ ହେଉଛି…',
    ongoingProjectsHeading: 'ଚାଲୁଛି / ପ୍ରି-ପ୍ରଡକ୍ସନ୍',
    inDevelopmentProjectsHeading: 'ଏବେ ବି ତିଆରି ହେଉଛି',
    noProjectsInStageNote: 'ଏଠି ଏଯାଏଁ କିଛି ନାହିଁ।',
    noOneAssignedNote: 'ଏଯାଏଁ କାହାକୁ ଦିଆଯାଇନି',
    writerRoleLabel: 'ଲେଖକ',
    independentWriterRoleLabel: 'ସ୍ୱାଧୀନ ଲେଖକ',
    adRoleLabel: 'AD',
    directorRoleLabel: 'ଡାଇରେକ୍ଟର',
    newProductionButton: 'ନୂଆ ପ୍ରଡକ୍ସନ୍ ଆରମ୍ଭ କର',
    importScreenplayIntro: 'ପ୍ରଡକ୍ସନ୍ ମ୍ୟାନେଜମେଣ୍ଟ ପାଇଁ ଖାଲି ଗୋଟେ ପୂରା ସ୍କ୍ରିନପ୍ଲେ ଦରକାର — ଏଇ ଆପ୍‌ରେ ଲେଖିଥିଲେ ବି ଚଳିବ, ବାହାରେ ଲେଖିଥିଲେ ବି ଚଳିବ।',
    uploadScreenplayFileButton: 'ସ୍କ୍ରିନପ୍ଲେ ଫାଇଲ୍ ଅପଲୋଡ୍ କର',
    screenplayFileFormatsNote: 'Final Draft (.fdx), Scrite (.scrite), Word (.docx/.doc), PDF, ଆଉ ପ୍ଲେନ୍ ଟେକ୍ସଟ୍ — ସବୁ ଚଳିବ।',
    importScreenplayOrPaste: 'ନହେଲେ ସିଧା ଏଠି ପେଷ୍ଟ କର:',
    importScreenplayPlaceholder: 'ତୋ ପୂରା ସ୍କ୍ରିନପ୍ଲେ ଏଠି ପେଷ୍ଟ କର…',
    importScreenplayButton: 'ସ୍କ୍ରିନପ୍ଲେ ଆଣ',
    importingScreenplayLabel: 'ଟିକେ ରହ, ସ୍କ୍ରିନପ୍ଲେ ପଢ଼ୁଛି…',
    reimportScreenplayButton: 'ନୂଆ ଡ୍ରାଫ୍ଟ ଅପଲୋଡ୍ କର',
    reimportScreenplayIntro: 'ରାଇଟରଙ୍କ ନୂଆ ଡ୍ରାଫ୍ଟ ତଳେ ପେଷ୍ଟ କର। ତୁ ଆଗରୁ ଭରିଥିବା ସିନ୍ ନମ୍ବର, କାଷ୍ଟ, କଣ୍ଟାକ୍ଟ ନମ୍ବର ଆଉ ଫଟୋ ଯେମିତି ଅଛି ସେମିତି ରହିବ — କ\'ଣ ନୂଆ ଆସିଲା ବା କ\'ଣ ମିଳିଲାନି, ତା\'ର ଗୋଟେ ସାରାଂଶ ପାଇବୁ, ଦେଖିନେବୁ।',
    reimportingScreenplayLabel: 'ଟିକେ ରହ, ନୂଆ ଡ୍ରାଫ୍ଟ ଚେକ୍ କରୁଛି…',
    confirmReimportScreenplayButton: 'ସ୍କ୍ରିନପ୍ଲେ ଅପଡେଟ୍ କର',
    reimportChangesHeading: 'ସ୍କ୍ରିନପ୍ଲେ ଅପଡେଟ୍ ହେଇଗଲା — ଏଇ ସବୁ ବଦଳିଛି:',
    reimportAddedScenesLabel: 'ନୂଆ ସିନ୍',
    reimportRemovedScenesLabel: 'ସ୍କ୍ରିପ୍ଟରେ ଆଉ ନଥିବା ସିନ୍',
    reimportAddedCharactersLabel: 'ନୂଆ ଚରିତ୍ର',
    reimportRemovedCharactersLabel: 'ଆଉ ମିଳୁନଥିବା ଚରିତ୍ର (କାଷ୍ଟ ଇନଫୋ ରହିଛି — ଜାଣିଶୁଣି କାଟିଥିଲେ ନିଜେ ହଟେଇଦେ)',
    reimportAddedLocationsLabel: 'ନୂଆ ଲୋକେସନ୍',
    reimportRemovedLocationsLabel: 'ଆଉ ମିଳୁନଥିବା ଲୋକେସନ୍ (ରହିଛି — ଜାଣିଶୁଣି କାଟିଥିଲେ ନିଜେ ହଟେଇଦେ)',
    reimportShootScheduleWarning: 'ଧ୍ୟାନ ଦେ: ଏ ପ୍ରୋଜେକ୍ଟର ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ଆଗରୁ ଅଛି। ସିନ୍ ନମ୍ବର ବା ଅର୍ଡର ବଦଳିଥାଇପାରେ, ତେଣୁ ସିଡ୍ୟୁଲ୍ ପୁଣି ବନେଇଦେ — ନହେଲେ ସୁଟିଂ ଦିନ ସହ ଠିକ୍ ସିନ୍ ମେଳ ନ ଖାଇପାରେ।',
    stageIdeaLabel: 'ଆଇଡିଆ',
    stageSynopsisLabel: 'ଗଳ୍ପ ସିନୋପସିସ୍',
    stageThreeActLabel: 'ତିନି ଅଙ୍କ',
    stageSceneListLabel: 'ସିନ୍ ଲିଷ୍ଟ',
    stageOptionalLabel: 'ଇଚ୍ଛାଧୀନ',
    stageCharactersLabel: 'ଚରିତ୍ର',
    stageBitSheetLabel: 'ବିଟ୍ ସିଟ୍',
    stageScreenplayLabel: 'ସ୍କ୍ରିନପ୍ଲେ',
    stageProductionLabel: 'ପ୍ରଡକ୍ସନ୍',
    stageBreakdownLabel: 'ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍',
    stageCrewLabel: 'କ୍ରୁ',
    stageScheduleLabel: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍',
    stageClapboardLabel: 'କ୍ଲାପବୋର୍ଡ',
    stageAdLabel: 'ସହକାରୀ ନିର୍ଦ୍ଦେଶକଙ୍କ ପାଇଁ',
    appModeSettingsOption: 'ସେଟିଂସ୍',
    appModeSettingsHint: 'ସମସ୍ତ ଆପ୍ ବ୍ୟବହାର କରୁଥିବା Google AI କୀ — ଏଠାରେ ଦିଅ (କେବଳ ଆଡମିନ୍)',
    stageSmartLabel: 'ସ୍ମାର୍ଟ ସିଡ୍ୟୁଲର୍',
    adHeading: 'ସହକାରୀ ନିର୍ଦ୍ଦେଶକଙ୍କ ପାଇଁ',
    sceneNamesButton: 'ନାମ ଓ ସ୍ଥାନ',
    sceneNamesBack: 'ବନ୍ଦ କରନ୍ତୁ',
    clapboardSceneLabel: 'ସିନ୍',
    clapboardPickFromSchedule: 'ସିଡ୍ୟୁଲ୍‌ରୁ ବାଛ…',
    clapboardSceneManualPlaceholder: 'ନହେଲେ ସିନ୍ ନମ୍ବର ଟାଇପ୍ କର',
    clapboardShotLabel: 'ସଟ୍',
    clapboardTakeLabel: 'ଟେକ୍',
    clapboardTapHintStart: 'ଆରମ୍ଭ କରିବାକୁ ସୁଟ୍ ଟିପ',
    clapboardTapHintStop: 'ବନ୍ଦ କରିବାକୁ ସୁଟ୍ ଟିପ',
    clapboardLogError: 'ଆରେ, ସେ କ୍ଲାପ୍ ସେଭ୍ ହେଲାନି — ଇଣ୍ଟରନେଟ୍ ଦେଖ, ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    clapboardHistoryHeading: 'କ୍ଲାପ୍ ହିଷ୍ଟ୍ରି',
    clapboardHistoryEmpty: 'ଏଯାଏଁ କିଛି କ୍ଲାପ୍ ନାହିଁ।',
    clapboardNoBannerLabel: 'ଏଯାଏଁ ସୋ ବ୍ୟାନର୍ ଅପଲୋଡ୍ ହେଇନି',
    clapboardChangeBannerButton: 'ବ୍ୟାନର୍ ବଦଳା',
    clapboardUploadingBannerLabel: 'ଅପଲୋଡ୍ ହେଉଛି…',
    crewHeading: 'କ୍ରୁ',
    downloadAllCrewExcelLabel: 'ପୂରା କ୍ରୁ ଡାଉନଲୋଡ୍ କର (Excel)',
    artDepartmentHeading: 'ଆର୍ଟ ଡିପାର୍ଟମେଣ୍ଟ',
    costumeDepartmentHeading: 'କଷ୍ଟ୍ୟୁମ୍ ଡିପାର୍ଟମେଣ୍ଟ',
    directionTeamHeading: 'ଡାଇରେକ୍ସନ୍ ଟିମ୍',
    productionTeamHeading: 'ପ୍ରଡକ୍ସନ୍ ଟିମ୍',
    otherCrewHeading: 'ବାକି / ଅତିରିକ୍ତ କ୍ରୁ',
    crewGroupHeading: 'କ୍ରୁ',
    crewNameLabel: 'ନାଁ',
    crewRoleLabel: 'କାମ / ପୋଷ୍ଟ',
    crewContactLabel: 'ଫୋନ୍ ନମ୍ବର',
    crewPhotoLabel: 'ଫଟୋ',
    crewCharacterLabel: 'ଚରିତ୍ର',
    addCrewMemberButton: 'ଯୋଡ଼',
    removeCrewMemberButton: 'ହଟା',
    modifyCrewMemberButton: 'ଏଡିଟ୍ କର',
    noCrewMembersYet: 'ଏଯାଏଁ କାହାକୁ ଯୋଡ଼ିନୁ।',
    allCharactersCastNotice: 'ସବୁ ଚରିତ୍ରଙ୍କ କାଷ୍ଟ ହେଇଗଲା!',
    castingActorNamePlaceholder: 'ଏ ରୋଲ୍ କିଏ କରୁଛି?',
    locationConfirmedNamePlaceholder: 'ଫାଇନାଲ୍ ଲୋକେସନ୍‌ର ନାଁ / ଠିକଣା',
    awaitingFormatPlaceholder: 'ଟିକେ ରହ, ତୋ ପିଚ୍ ଡେକ୍ ବନୁଛି…',
    revisePitchDeckPlaceholder: 'ପିଚ୍ ଡେକ୍‌ରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    reviseCharacterSheetPlaceholder: 'ଚରିତ୍ରରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    reviseThreeActPlaceholder: 'ତିନି-ଆକ୍ଟ ଢାଞ୍ଚାରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    reviseBitSheetPlaceholder: 'ବିଟ୍ ସିଟ୍‌ରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    reviseSceneListPlaceholder: 'ସିନ୍ ଲିଷ୍ଟରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    reviseSchedulePlaceholder: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍‌ରେ କ\'ଣ ବଦଳିବ? ଲେଖି Enter ଦବା…',
    idlePlaceholder: 'ଏବେ ବଦଳେଇବାକୁ କିଛି ନାହିଁ — ଆଗକୁ ଯିବାକୁ ଉପର ବଟନ୍ ଟିପ',
    changesChatToggleLabel: 'ଚେଞ୍ଜ ମାଗ',
    changesChatHeading: 'ଚେଞ୍ଜ',
    changesChatEmptyNote: 'ତଳେ ଚେଞ୍ଜ ଲେଖ — ସେଇଟା ଏଠି ଦେଖାଯିବ, ଆଉ କ\'ଣ ହେଲା ତାହା ବି।',
    changesChatWorkingLabel: 'କାମ ଚାଲିଛି ଭାଇ',
    generateIdeaButton: 'ଆଇଡିଆ ବନେଇଦେ',
    micButtonTitle: 'ଟାଇପ୍ ନ କରି କହିଦେ — ଓଡ଼ିଆ, ହିନ୍ଦୀ ବା ଇଂରାଜୀ, ମୁଁ ଲେଖିଦେବି',
    micTranscribingTitle: 'ତୁ ଯାହା କହିଲୁ ଲେଖୁଛି…',
    micButtonListeningTitle: 'ଶୁଣୁଛି… ବନ୍ଦ କରିବାକୁ କ୍ଲିକ୍ କର',
    micLanguageSelectTitle: 'କେଉଁ ଭାଷାରେ କହିବୁ?',
    micLanguageEnglish: 'EN',
    micLanguageHindi: 'HI',
    micLanguageOdia: 'OR',
    changesChatAppliedMessage: '✅ ହେଇଗଲା — ଚେଞ୍ଜ କରି ପୁଣି ବନେଇଦେଲି।',
    changesChatErrorMessage: '⚠️ ଆରେ, କିଛି ଗଡ଼ବଡ଼ ହେଇଗଲା — ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    agentChatInputPlaceholder: "କିଛି ବି ପଚାର, ନହେଲେ କ'ଣ ବଦଳେଇବି କହ — ଦରକାର ହେଲେ ଫଟୋ ବି ଲଗା…",
    agentChatAttachPhotoLabel: 'ଫଟୋ ଲଗା (ହାତଲେଖା ନୋଟ୍ ବା କାଷ୍ଟ ଫଟୋ)',
    useCameraLabel: 'କ୍ୟାମେରା ଖୋଲ',
    attachDocumentLabel: 'ଡକ୍ୟୁମେଣ୍ଟ ଲଗା (PDF ବା Word)',
    cameraModalHeading: 'ଫଟୋ ଉଠା',
    captureButtonLabel: 'କ୍ଲିକ୍ କର',
    captureAnotherButtonLabel: 'ଆଉ ଗୋଟେ ଉଠା',
    doneCapturingButtonLabel: 'ହେଇଗଲା',
    whatIsThisPrompt: "ଏଇଟା କ'ଣ?",
    describeAttachmentPlaceholder: "ଏଇଟା କ'ଣ? ଟିକେ କହ, ତା'ପରେ ପଠା…",
    cameraAccessError: 'କ୍ୟାମେରା ଖୋଲିପାରିଲିନି — ତୋ ବ୍ରାଉଜରରେ କ୍ୟାମେରା ପରମିସନ୍ ଦେଖ, ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    cameraNotAvailableError: 'ଏ ବ୍ରାଉଜରରେ କ୍ୟାମେରା ଚଳୁନି।',
    agentChatPhotoAttachedNote: 'ଫଟୋ ଲାଗିଗଲା',
    agentChatCancelledNote: 'ବାତିଲ୍ — କିଛି ବି ବଦଳିନି।',
    agentChatGreetingHi: 'ହାଏ',
    agentChatGreetingPrompt: "ଆଜି କ'ଣ କରିବା?",
    scheduleSuggestion1: 'ସିନ୍‌ରେ କିଛି ବଦଳା',
    scheduleSuggestion2: 'ଚରିତ୍ରଟା କିଏ କରିବ ବଦଳା',
    scheduleSuggestion3: "କେଉଁ ଦିନ କ'ଣ ସୁଟିଂ ଅଛି ପଚାର",
    breakdownSuggestion1: 'ଚରିତ୍ରଟା କିଏ କରିବ ବଦଳା',
    breakdownSuggestion2: 'କାଷ୍ଟ ଲିଷ୍ଟ ବିଷୟରେ ପଚାର',
    breakdownSuggestion3: 'ଲୋକେସନ୍ ବା ପ୍ରପ୍ସ ବିଷୟରେ ପଚାର',
    exportButtonLabel: 'ପ୍ରୋଜେକ୍ଟ ସେଭ୍ କର',
    exportingProjectLabel: 'ସେଭ୍ କରୁଛି…',
    connectGoogleContactsButton: 'Google Contacts ଯୋଡ଼',
    googleContactsConnectedLabel: '✅ Google Contacts ଯୋଡ଼ା ହେଇଛି',
    googleContactsConnectedNotice: 'ହେଇଗଲା — Google Contacts ଯୋଡ଼ିହେଇଗଲା।',
    googleContactsErrorNotice: 'Google Contacts ଯୋଡ଼ିହେଲାନି। ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    pickFromContactsButton: 'Google Contacts ରୁ ବାଛ',
    downloadAuditionSidesButton: 'ଚରିତ୍ରର ସ୍କ୍ରିପ୍ଟ ଡାଉନଲୋଡ୍ କର',
    auditionSidesHint: "ଏ ଚରିତ୍ର ଥିବା ସବୁ ସିନ୍, ସ୍କ୍ରିପ୍ଟରୁ ତା'ର ଅସଲ ଡାଇଲଗ୍ ସହିତ — ଯେଉଁ ସିନ୍‌ରେ କିଛି କହୁନି ସେଠି ସେ କ'ଣ କରୁଛି ତା'ର ବିବରଣୀ — ଯାହାଦ୍ୱାରା ତୁ ଆର୍ଟିଷ୍ଟକୁ ସେଲ୍ଫ-ଟେପ୍ ଅଡିସନ୍ ପାଇଁ ପୁରା ପ୍ୟାକେଟ୍ ପଠେଇପାରିବୁ।",
    sendWhatsAppButton: 'WhatsApp ରେ ପଠା',
    sendingWhatsAppLabel: 'ରେଡି କରୁଛି…',
    invalidPhoneNumberNotice: 'ଏ ନମ୍ବରଟା WhatsApp ପାଇଁ ଠିକ୍ ଲାଗୁନି।',
    whatsAppShareLinkErrorNotice: 'WhatsApp ଲିଙ୍କ୍ ବନିପାରିଲାନି। ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    searchContactsPlaceholder: 'କଣ୍ଟାକ୍ଟ ଖୋଜ…',
    loadingContactsLabel: 'କଣ୍ଟାକ୍ଟ ଲୋଡ୍ ହେଉଛି…',
    noContactsFound: 'ଏମିତି କେହି ମିଳିଲେନି।',
    importButtonLabel: 'ପ୍ରୋଜେକ୍ଟ ଖୋଲ',
    importInvalidFile: 'ଏଇଟା ଏଠୁ ଏକ୍ସପୋର୍ଟ କରିଥିବା ପ୍ରୋଜେକ୍ଟ ଫାଇଲ୍ ପରି ଲାଗୁନି।',
    pinIconTitle: 'ପ୍ରୋଜେକ୍ଟ ପିନ୍ କର',
    unpinIconTitle: 'ପିନ୍ ହଟା',
    deleteIconTitle: 'ପ୍ରୋଜେକ୍ଟ ଡିଲିଟ୍ କର',
    deleteProjectConfirm: 'ପକ୍କା ଏ ପ୍ରୋଜେକ୍ଟ ଡିଲିଟ୍ କରିବୁ? ଆଉ ଫେରିବନି — ଅନଡୁ ହେବନି।',
    bulkDeleteProjectsConfirm: (count) => `ପକ୍କା ବାଛିଥିବା ${count}ଟି ପ୍ରୋଜେକ୍ଟ ଡିଲିଟ୍ କରିବୁ? ଆଉ ଫେରିବନି — ଅନଡୁ ହେବନି।`,
    selectProjectCheckboxTitle: 'ଏ ପ୍ରୋଜେକ୍ଟ ବାଛ',
    deleteSelectedProjectsButton: (count) => `ବାଛିଥିବା ଡିଲିଟ୍ କର (${count})`,
    deletingSelectedProjectsButton: 'ଡିଲିଟ୍ ହେଉଛି…',
    startStageLabel: 'କେଉଁଠୁ ଆରମ୍ଭ କରିବୁ:',
    startStageIdea: 'ଆଇଡିଆ',
    startStageSynopsis: 'ସିନୋପସିସ୍',
    startStageBitSheet: 'ବିଟ୍ ସିଟ୍',
    startStageSceneList: 'ସିନ୍ ଲିଷ୍ଟ',
    skipPastePlaceholderIdea: 'ତୋ ଆଇଡିଆ ଏଠି ପେଷ୍ଟ କର…',
    skipPastePlaceholderSynopsis: 'ତୋ ସିନୋପସିସ୍ ବା ପିଚ୍ ଏଠି ପେଷ୍ଟ କର…',
    skipPastePlaceholderBitSheet: 'ତୋ ବିଟ୍ ସିଟ୍ (ପ୍ଲଟ୍ ପଏଣ୍ଟ) ଏଠି ପେଷ୍ଟ କର…',
    skipPastePlaceholderSceneList: 'ତୋ ସିନ୍-ବାଏ-ସିନ୍ ୱାନ୍-ଲାଇନର୍ ଏଠି ପେଷ୍ଟ କର…',
    skipRuntimeLabel: 'ମୋଟାମୋଟି କେତେ ଲମ୍ବା? (ମିନିଟ୍)',
    skipContinueButton: 'ଚାଲ ଆଗକୁ',
    skipContinueButtonLoading: 'କାମ ଚାଲିଛି…',
    skipQuotaNote: 'ଜାଣିରଖ: ଏଇଟା ପଛରେ ଆଗ ଷ୍ଟେଜ୍‌ଗୁଡ଼ା ଛୋଟରେ, ମେଳ ଖାଇଲା ପରି ନିଜେ ବନେଇଦେବ, ଯାହାଦ୍ୱାରା ବାକି ଆପ୍ ଠିକ୍‌ଠାକ୍ ଚାଲିବ — ଏଥିରେ ଆଉ କିଛି AI କଲ୍ ଖର୍ଚ୍ଚ ହେବ (ଫ୍ରି-ଟିଅର୍‌ରେ ଦିନକୁ ଲିମିଟ୍ ଅଛି, ତେଣୁ ଜାଣିବା ଦରକାର)। ଏବେ ପାଇଁ ଖାଲି ଫିଲ୍ମ।',
    instruction: `ତଳେ ତୋ ଫିଲ୍ମ ଆଇଡିଆ ଲେଖ, ତା'ପରେ "ଆଇଡିଆ ବନେଇଦେ" ଦବା।`,
    placeholder: 'ଯେମିତି: ଓଡ଼ିଶା କୂଳର ଜଣେ ମାଛୁଆ ଏମିତି ଗୋଟେ ଡଙ୍ଗା ପାଏ, ଯେଉଁଟା ପୁନେଇଁ ରାତିରେ ସମୁଦ୍ରରୁ ଖାଲି ଫେରେ...',
    generate: 'ବନେଇଦେ',
    generating: 'ଟିକେ ରହ, ବନଉଛି…',
    storylineSuggestions: 'ତୋ ପାଇଁ କିଛି ଗପ ଆଇଡିଆ:',
    optionLabel: (n) => `ଅପସନ୍ ${n}`,
    chooseThisOne: 'ଏଇଟା ନେ',
    appModeQuestion: "ଆଜି କ'ଣ ବନେଇବା ଭାଇ — ମୁଭି ନା AI ମୁଭି?",
    appModeMovieOption: 'ମୁଭି',
    appModeAiMovieOption: 'AI ମୁଭି',
    appModeMovieHint: 'ଲେଖ, ପ୍ଲାନ୍ କର, ସୁଟ୍ କର — ତୋ ଫିଲ୍ମ, ଆରମ୍ଭରୁ ଶେଷ ଯାଏ',
    appModeAiMovieHint: 'AI ସାଙ୍ଗରେ ପୁରା ଫିଲ୍ମ ବନା — ଗପରୁ ସ୍କ୍ରିନ୍ ଯାଏ',
    appModeMoneyOption: 'ମନି ମିଟର',
    appModeMoneyHint: 'କେଉଁ ପ୍ରୋଜେକ୍ଟ ଓ କେଉଁ ୟୁଜର AI ରେ କେତେ ଖର୍ଚ୍ଚ କଲେ (କେବଳ ଆଡମିନ୍)',
    appModeSchedulerOption: 'ସ୍ମାର୍ଟ ସିଡ୍ୟୁଲର୍',
    appModeSchedulerHint: 'ଆପଣ ଦେଇଥିବା ଦିନରେ ପୁରା ସୁଟିଂ ଯୋଜନା କରୁଥିବା ଏଜେଣ୍ଟ (କେବଳ ଆଡମିନ୍)',
    aiMovieProductionLabel: 'ପ୍ରଡକ୍ସନ୍',
    aiMovieAnalyzeIntro: 'ଯାହା ବି ପେଷ୍ଟ କର — କନସେପ୍ଟ, ଗପ, ସିନୋପସିସ୍, ବିଟ୍ ସିଟ୍ ବା ସ୍କ୍ରିନପ୍ଲେ — ମୁଁ କହିଦେବି ସେଇଟା କେଉଁ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieAnalyzePlaceholder: 'ଯାହା ବି ଏଠି ପେଷ୍ଟ କର…',
    aiMovieAnalyzeButton: 'ଦେଖ ତ',
    aiMovieAnalyzingLabel: 'ଟିକେ ରହ, ଦେଖୁଛି…',
    aiMovieStageResultConcept: 'ଏଇଟା କନସେପ୍ଟ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieStageResultStory: 'ଏଇଟା ଗପ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieStageResultSynopsis: 'ଏଇଟା ସିନୋପସିସ୍ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieStageResultBitsheet: 'ଏଇଟା ବିଟ୍ ସିଟ୍ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieStageResultScreenplay: 'ଏଇଟା ସ୍କ୍ରିନପ୍ଲେ ଷ୍ଟେଜ୍‌ରେ ଅଛି।',
    aiMovieStageResultOther: 'ଏଇଟା କେଉଁ ଷ୍ଟେଜ୍‌ର, ପକ୍କା କହିପାରୁନି।',
    aiMovieProceedButton: 'ଚାଲ ଆଗକୁ',
    aiMovieBackfillingLabel: 'ଟିକେ ରହ, ଆଗ ଷ୍ଟେଜ୍‌ଗୁଡ଼ା ଭରୁଛି…',
    aiMovieBackfillNoteEarliest: 'ଏଇଟା ତ ପ୍ରଥମ ଷ୍ଟେଜ୍ — ଆଗରେ ଭରିବାକୁ କିଛି ନାହିଁ।',
    aiMovieBackfillNoteOther: 'ଷ୍ଟେଜ୍ ପକ୍କା ଜାଣିପାରିଲିନି, ତେଣୁ ନିଜେ କିଛି ଭରିନି।',
    aiMovieStoryLayerHeading: 'ଗପ',
    aiMovieSynopsisLayerHeading: 'ସିନୋପସିସ୍',
    aiMoviePlotLayerHeading: 'ପ୍ଲଟ୍',
    aiMovieCharacterArcLayerHeading: 'ଚରିତ୍ରର ଯାତ୍ରା',
    aiMovieReferenceHeading: 'ରେଫରେନ୍ସ ମାଲ୍',
    aiMovieReferenceIntro: 'ଏଜେଣ୍ଟମାନଙ୍କୁ କାମ ପାଇଁ ଆଉ କିଛି ସୋର୍ସ ଦେ — ତୋ ଗପ ଯେଉଁ ଅସଲ ବହିରୁ ନିଆଯାଇଛି, ବା ତୋ ନିଜ ଚରିତ୍ର/ପ୍ରପର୍ଟି/ଆର୍ଟ ଡିଟେଲ୍ସ — ସେମାନେ ନିଜେ କିଛି ବନେଇବା ବଦଳରେ ଏଇଟାକୁ ହିଁ ଶେଷ କଥା ବୋଲି ମାନିବେ। ତୁ ଯାହା ଯୋଡ଼ିବୁ ସେଇଟା ନିଜେ ପଢ଼ି ସଜେଇ ହେଇଯିବ, ହାତରେ ଲେବଲ୍ ଦେବା ଦରକାର ନାହିଁ।',
    aiMovieReferencePastePlaceholder: 'ଏଠି ଟେକ୍ସଟ୍ ପେଷ୍ଟ କର…',
    aiMovieReferenceAddButton: 'ଯୋଡ଼',
    aiMovieReferenceAddingLabel: 'ଯୋଡ଼ୁଛି…',
    aiMovieReferenceUploadButton: 'ଫାଇଲ୍ ଅପଲୋଡ୍ କର (PDF, Word, text, markdown, ବା ଅନେକ ଫାଇଲ୍‌ର .zip)',
    aiMovieReferenceUploadingLabel: 'ଅପଲୋଡ୍ ହେଉଛି…',
    aiMovieReferenceEmptyNote: 'ଏଯାଏଁ କିଛି ଯୋଡ଼ିନୁ।',
    aiMovieReferenceRemoveTitle: 'ହଟା',
    aiMovieReferenceUntitledLabel: 'ନାଁ ନାହିଁ',
    aiMovieGenerateFromReferenceButton: 'ଏଥିରୁ ଗପ ବନେଇଦେ',
    aiMovieGeneratingFromReferenceLabel: 'ଟିକେ ରହ, ବନଉଛି…',
    aiMovieStageLabelStory: 'ଗପ',
    aiMovieStageLabelSynopsis: 'ସିନୋପସିସ୍',
    aiMovieStageLabelCharacterArc: 'ଚରିତ୍ର',
    aiMovieStageLabelThreeAct: 'ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା',
    aiMovieStageLabelPlot: 'ବିଟ୍ ସିଟ୍',
    aiMovieStageLabelScreenplay: 'ସ୍କ୍ରିନପ୍ଲେ',
    aiMovieGenerateStageButton: (label) => `${label} ବନେଇଦେ`,
    aiMovieGeneratingStageLabel: 'ଟିକେ ରହ, ବନଉଛି…',
    aiMovieAllStagesLockedNote: 'ଭାଇ, ସବୁ ଲକ୍ ହେଇଗଲା — ଗପ, ସିନୋପସିସ୍, ଚରିତ୍ର, ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା, ବିଟ୍ ସିଟ୍ ଆଉ ସ୍କ୍ରିନପ୍ଲେ ସବୁ ଅପ୍ରୁଭ୍ ହେଇଗଲା।',
    aiMovieThreeActTurningPointLabel: 'ଟର୍ନିଂ ପଏଣ୍ଟ',
    aiMovieDeleteProjectButton: 'ଡିଲିଟ୍ କର',
    aiMovieDeleteProjectConfirm: 'ପକ୍କା ଏ AI Movie ପ୍ରୋଜେକ୍ଟ ଡିଲିଟ୍ କରିବୁ? ସବୁଦିନ ପାଇଁ ଚାଲିଯିବ — ଆଉ ଫେରେଇ ହେବନି।',
    aiMovieSeedAkhadaButton: 'ନୂଆ ଗପ: Akhada (ତୋ ଅପଲୋଡ୍ କରିଥିବା ଫାଇଲ୍‌ରୁ)',
    aiMovieSeedingAkhadaLabel: 'ତିଆରି କରୁଛି…',
    aiMovieFillAkhadaStagesButton: 'ତୋ ଫାଇଲ୍‌ରୁ ସିନୋପସିସ୍ → ବିଟ୍ ସିଟ୍ ଭରିଦେ (ପୁଣି ରିଭ୍ୟୁ ନ କରି)',
    aiMovieFillingAkhadaStagesLabel: 'ଭରୁଛି…',
    aiMovieFillBeatDurationsButton: 'ତୋ ଫାଇଲ୍‌ରୁ ବିଟ୍‌ର ଠିକ୍ ଟାଇମ୍ ସିଙ୍କ୍ କର',
    aiMovieFillingBeatDurationsLabel: 'ସିଙ୍କ୍ କରୁଛି…',
    aiMovieFillBeatDurationsResultNote: (updated, total) => `ହେଇଗଲା — ${total}ଟା ବିଟ୍ ଭିତରୁ ${updated}ଟାର ଟାଇମ୍ ଠିକ୍ କରିଦେଲି।`,
    aiMovieScreenplayGenerateButton: 'ସ୍କ୍ରିନପ୍ଲେ ଲେଖିଦେ',
    aiMovieScreenplayStartingLabel: 'ଆରମ୍ଭ କରୁଛି…',
    aiMovieScreenplayBeatWritingLabel: 'ଟିକେ ରହ, ଏ ବିଟ୍‌ର ସିନ୍ ଲେଖୁଛି…',
    aiMovieScreenplayBeatWaitingLabel: 'ଏହି ବିଟ୍ ଏଯାଏଁ ଲେଖା ହୋଇନାହିଁ — ବିଟ୍‌ଗୁଡ଼ିକ ଗୋଟିକ ପରେ ଗୋଟିଏ ଲେଖାଯାଏ, ଏହାର ପାଳି ଆସିନାହିଁ। ଉପରର କାର୍ଡରେ ଏବେ କ’ଣ ଲେଖାଯାଉଛି ଦେଖାଯାଏ (କିଛି ନ ଚାଲିଥିଲେ “ପୁରା ସ୍କ୍ରିନପ୍ଲେ ଲେଖ” ଦବାଅ)।',
    aiMovieScreenplayBeatErrorLabel: 'ଆରେ, ଏ ବିଟ୍ ଲେଖିବାବେଳେ କିଛି ଗଡ଼ବଡ଼ ହେଇଗଲା।',
    aiMovieScreenplayRetryButton: 'ଆଉ ଥରେ ଚେଷ୍ଟା କର',
    aiMovieBeatShortNote: 'ଏ ବିଟ୍ ବିଟ୍ ସିଟ୍‌ର ଟାଇମ୍‌ଠୁ ଛୋଟ — ତଳେ "… ପର୍ଯ୍ୟନ୍ତ ବଢ଼ା" ଦବା (ଯାହା ଲେଖା ହେଇଛି ସବୁ ରହିବ)।',
    aiMovieBeatLongNote: 'ଏ ବିଟ୍ ବିଟ୍ ସିଟ୍‌ର ଟାଇମ୍‌ଠୁ ଲମ୍ବା ହେଇଗଲା — ଛୋଟ କରିବାକୁ ଗୋଟେ ସିନ୍‌ରେ "AI କୁ ବଦଳେଇବାକୁ କହ" ଦବା।',
    aiMovieDoctorButton: 'ସ୍କ୍ରିପ୍ଟ ଡକ୍ଟର',
    aiMovieDoctorRerunButton: 'ସ୍କ୍ରିପ୍ଟ ଡକ୍ଟର ପୁଣି ଚଲା',
    aiMovieDoctorRunningLabel: 'ଏ ବିଟ୍ ଚେକ୍ କରୁଛି…',
    aiMovieDoctorNoNotes: 'ସବୁ ଠିକ୍ ଅଛି — ଏ ବିଟ୍‌ରେ ସେମିତି କିଛି ଅସୁବିଧା ନାହିଁ।',
    aiMovieDoctorMajor: 'ବଡ଼',
    aiMovieDoctorMinor: 'ଛୋଟ',
    aiMovieDoctorSceneLabel: (n) => `ସିନ୍ ${n}`,
    aiMovieDoctorWholeBeatLabel: 'ପୁରା ବିଟ୍',
    aiMovieDoctorCategoryLabels: { pacing: 'ପେସିଂ', story_logic: 'ଗପର ଲଜିକ୍', continuity: 'କଣ୍ଟିନ୍ୟୁଇଟି', character: 'ଚରିତ୍ର', setup_payoff: 'ସେଟଅପ୍ / ପେଅଫ୍', world_rules: 'ଦୁନିଆର ନିୟମ', emotion: 'ଇମୋସନ୍', interval: 'ଇଣ୍ଟରଭାଲ୍' },
    aiMovieDoctorFixLabel: 'ଫିକ୍ସ',
    aiMovieDoctorApplyButton: 'ଏ ଫିକ୍ସ ଲଗା',
    aiMovieDoctorApplyingLabel: 'ଲଗଉଛି…',
    aiMovieDoctorAppliedLabel: '✓ ଲାଗିଗଲା',
    aiMovieDoctorSceneChangedLabel: 'ଚେକ୍ ପରେ ଏ ସିନ୍ ବଦଳିଛି — ସ୍କ୍ରିପ୍ଟ ଡକ୍ଟର ପୁଣି ଚଲା।',
    aiMovieDoctorUseInRequestChangesButton: 'ଏହା ଦେଇ AI କୁ ବଦଳେଇବାକୁ କହ',
    aiMovieDoctorWholeBeatWarning: `ଧ୍ୟାନ ଦେ: ଏହା ପୁରା ବିଟ୍ ପୁଣି ଲେଖିବ — ଏହାର ସିନ୍ ଆଉ ଡାଇଲଗ୍ ବଦଳିଯିବ। ଚାହିଁଲେ ଫିକ୍ସ ଏଡିଟ୍ କର, ତା'ପରେ "ପଠେଇଦେ" ଦବା।`,
    aiMovieSongSheetLabel: 'ଗୀତ',
    aiMovieWriteSongSheetButton: 'ଗୀତ ସିଟ୍ ଲେଖିଦେ',
    aiMovieRewriteSongSheetButton: 'ଗୀତ ସିଟ୍ ପୁଣି ଲେଖ',
    aiMovieWritingSongSheetLabel: 'ଟିକେ ରହ, ଗୀତ ସିଟ୍ ଲେଖୁଛି…',
    aiMovieSongSituationLabel: 'ପରିସ୍ଥିତି',
    aiMovieSongPurposeLabel: "କ'ଣ ବଦଳୁଛି",
    aiMovieSongMoodLabel: 'ମୁଡ୍',
    aiMovieSongMusicLabel: 'ମ୍ୟୁଜିକ୍',
    aiMovieSongSingersLabel: 'ଗାୟକ',
    aiMovieSongLyricistBriefLabel: 'ଗୀତିକାରଙ୍କ ପାଇଁ ନୋଟ୍',
    aiMovieSongPicturizationLabel: 'କେମିତି ସୁଟ୍ ହେବ',
    aiMovieSetIntervalButton: (minutes) => (minutes ? `ଏ ବିଟ୍ ପରେ ଇଣ୍ଟରଭାଲ୍ ଦେ (${minutes} ମିନିଟ୍‌ରେ)` : 'ଏ ବିଟ୍ ପରେ ଇଣ୍ଟରଭାଲ୍ ଦେ'),
    aiMovieRemoveIntervalButton: 'ଇଣ୍ଟରଭାଲ୍ ହଟା',
    aiMovieIntervalMarker: '— ଏ ବିଟ୍ ପରେ ଇଣ୍ଟରଭାଲ୍ —',
    aiMovieScenePurposeLabels: { plot_advancing: 'ଗପ', character_revealing: 'ଚରିତ୍ର', both: 'ଗପ + ଚରିତ୍ର' },
    aiMovieScreenplayPdfButton: (lang) => `ସ୍କ୍ରିନପ୍ଲେ PDF ଡାଉନଲୋଡ୍ କର (${lang === 'hi' ? 'ହିନ୍ଦୀ' : 'ଇଂରାଜୀ'})`,
    aiMovieExtendToTargetButton: (target) => `${aiMovieDurationText(target, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')} ପର୍ଯ୍ୟନ୍ତ ବଢ଼ା`,
    aiMovieExtendingToTargetLabel: 'ଟିକେ ରହ, ଏ ବିଟ୍ ବଢ଼ଉଛି…',
    aiMovieExtendToTargetNote: "ଯାହା ଲେଖା ହେଇଛି ସବୁ ସିନ୍ ଆଉ ଡାଇଲଗ୍ ରହିବ — ବିଟ୍ ସିଟ୍‌ର ଟାଇମ୍ ନ ହେବା ଯାଏଁ ଖାଲି ଆହୁରି ସ୍କ୍ରିନପ୍ଲେ ଯୋଡ଼ିବ (ଆଗେ ଡାଇଲଗ୍, ତା'ପରେ ନୂଆ ସିନ୍)।",
    aiMovieScreenplayBeatOfLabel: (index, total) => `ବିଟ୍ ${index} / ${total}`,
    aiMovieScreenplayAllApprovedNote: 'ପୁରା ସ୍କ୍ରିନପ୍ଲେ ଡ୍ରାଫ୍ଟ ସରିଗଲା ଭାଇ — ସବୁ ବିଟ୍ ଅପ୍ରୁଭ୍ ହେଇଗଲା!',
    aiMovieReviseSceneButton: 'AI କୁ ବଦଳେଇବାକୁ କହ',
    aiMovieReviseSceneCancelButton: 'ବାତିଲ୍',
    aiMovieReviseScenePlaceholder: `ଚାହିଁଲେ ଲେଖ — କ'ଣ ବଦଳେଇବା କହ, ଯେମିତି "ଟିକେ ଲମ୍ବା କର", "ମୁଡ୍ ବଦଳା", "ଶେଷଟା ଠିକ୍ କର" (ଖାଲି ଛାଡ଼ିଲେ AI ନିଜେ ଭଲ କରିଦେବ)`,
    aiMovieReviseSceneSubmitButton: 'ପଠେଇଦେ',
    aiMovieRevisingSceneLabel: 'ବଦଳଉଛି…',
    aiMovieSceneDurationLabel: (minutes) => `ଲମ୍ବ: ~${aiMovieDurationText(minutes, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')}`,
    aiMovieTotalRuntimeLabel: (total, target) => `ମୋଟ ପାଖାପାଖି: ${aiMovieDurationText(total, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')} (ଟାର୍ଗେଟ୍: ${aiMovieDurationText(target, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')})`,
    aiMovieWriteDialogueButton: 'ଡାଇଲଗ୍ ଲେଖିଦେ',
    aiMovieRewriteDialogueButton: 'ଡାଇଲଗ୍ ପୁଣି ଲେଖ',
    aiMovieDialogueCancelButton: 'ବାତିଲ୍',
    aiMovieDialoguePlaceholder: 'ଚାହିଁଲେ — ଡାଇଲଗ୍ ପାଇଁ କିଛି ଡାଇରେକ୍ସନ୍ ଦେ, ଯେମିତି "ଏଇଟାକୁ ଗୋଟେ ଟେନ୍ସ ଝଗଡ଼ା କର" (ଖାଲି ଛାଡ଼ିଲେ AI ନିଜେ ଠିକ୍ କରିବ)',
    aiMovieBeatNarrationButton: 'ଏ ପୁରା ବିଟ୍ ପାଇଁ ନରେସନ୍',
    scriptThemeLabel: 'ପେଜ୍ ରଙ୍ଗ',
    movieScriptNotWrittenLabel: 'ଏଯାଏଁ ଲେଖା ହେଇନି',
    movieScriptNotWrittenShort: 'ଲେଖା ହେଇନି',
    movieScriptOutlineLabel: 'ଆଉଟଲାଇନ୍',
    movieScriptApproveFirstNote: "ଆଗେ ତଳେ ସିନ୍ ଲିଷ୍ଟ ଅପ୍ରୁଭ୍ କର, ତା'ପରେ ସିନ୍ ଲେଖିବା ଆରମ୍ଭ କରିବା।",
    movieScriptEditSubmitNote: '"ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା — AI ବନାନ, ଗ୍ରାମାର୍ ଆଉ ଭାଷା ଠିକ୍ କରିଦେବ (ଆକ୍ସନ୍ ଲାଇନ୍ ଇଂରାଜୀରେ, ଡାଇଲଗ୍ ଏ ସିନ୍‌ର ଭାଷାରେ — ଯେମିତି ଓଡ଼ିଆ ସିନ୍‌ରେ ଇଂରାଜୀ ବା ରୋମାନ୍ ଅକ୍ଷରରେ ଲେଖା), ତୋ ଶବ୍ଦ ଆଉ ଘଟଣା ସେମିତି ରଖିବ, ଆଉ ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ କରିବ। Final Draft ଫର୍ମାଟ୍‌ରେ ମଧ୍ୟ ସଜାଡ଼ିଦେବ (CHARACTER ନାମ ବଡ଼ ଅକ୍ଷରରେ, (CONT\'D), CUT TO: ଭଳି ଟ୍ରାନଜିସନ୍)।',
    movieScriptCheckNote: 'ସ୍କ୍ରିପ୍ଟ ଲେଖା ସରିଲେ: ଲେଖା ହେଇଥିବା ସବୁ ସିନ୍‌ର ବନାନ, ଗ୍ରାମାର୍ ଆଉ ଭାଷା ଚେକ୍ କରେ — ତୋ କଣ୍ଟେଣ୍ଟ ସେମିତି ରହେ। ଠିକ୍ ହେଇଥିବା ପ୍ରତି ସିନ୍ ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ ହୁଏ।',
    movieScriptCheckConfirm: (scenes, calls) => `ପୁରା ସ୍କ୍ରିପ୍ଟ ଚେକ୍ କରିବୁ? ଲେଖା ହେଇଥିବା ${scenes}ଟା ସିନ୍ ସବୁ ଦେଖିବ — ପାଖାପାଖି ${calls}ଟା AI କଲ୍, କିଛି ମିନିଟ୍ ଲାଗିପାରେ। ପଛପଟେ ଚାଲିବ।`,
    movieScriptCheckRunningLabel: (done, total) => `ସିନ୍ ଚେକ୍ କରୁଛି… ${done} / ${total || '…'}`,
    movieScriptCheckShowReport: (fixes, scenes) => `ରିପୋର୍ଟ ଦେଖ (${scenes}ଟା ସିନ୍‌ରେ ${fixes}ଟା ଫିକ୍ସ)`,
    movieScriptCheckSceneLabel: (number, heading) => `ସିନ୍ ${number}: ${heading}`,
    movieScriptCheckChangedNote: (count) => `${count}ଟା ଲାଇନ୍ ଠିକ୍ ହେଲା।`,
    movieBreakdownStaleNote: 'ଧ୍ୟାନ ଦେ: ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍ ବନିବା ପରେ ସ୍କ୍ରିପ୍ଟ ବଦଳିଛି — ଅପଡେଟ୍ କରିବାକୁ ପ୍ରଡକ୍ସନ୍‌ରେ ବ୍ରେକଡାଉନ୍ ପୁଣି ଚଲା।',
    aiMovieScriptCheckButton: '✔ ପୁରା ସ୍କ୍ରିପ୍ଟ ଚେକ୍ କର',
    aiMovieScriptCheckRunningLabel: (done, total) => `ବିଟ୍ ${Math.min(done + 1, total)} / ${total} ଚେକ୍ କରୁଛି…`,
    aiMovieScriptCheckNote: 'ସ୍କ୍ରିପ୍ଟ ଲେଖା ସରିଲେ: ଲେଖା ହେଇଥିବା ସବୁ ବିଟ୍‌ର ବନାନ, ଗ୍ରାମାର୍ ଆଉ ଭାଷା ହିନ୍ଦୀ ଓ ଇଂରାଜୀ ଦୁଇଟାରେ ଚେକ୍ କରେ — ତୋ କଣ୍ଟେଣ୍ଟ ସେମିତି ରହେ।',
    aiMovieScriptCheckRunningNote: 'ପଛପଟେ ଚାଲୁଛି — ତୁ କାମ ଚାଲୁ ରଖ ଭାଇ। ପ୍ରତି ବିଟ୍ ସରିଲେ ଠିକ୍ ହେଇଥିବା ସିନ୍ ଦେଖାଯିବ।',
    aiMovieScriptCheckDoneNote: (finishedAt, failed) => `ଶେଷ ଥର ପୁରା ଚେକ୍: ${finishedAt ? new Date(finishedAt).toLocaleString() : ''}${failed ? ` — ${failed}ଟା ବିଟ୍ ଚେକ୍ ହେଇପାରିଲାନି, ପୁଣି ଚଲେଇ ଦେଖ` : ''}।`,
    aiMovieScriptCheckConfirm: (beats) => `ପୁରା ସ୍କ୍ରିପ୍ଟ ଚେକ୍ କରିବୁ? ଲେଖା ହେଇଥିବା ${beats}ଟା ବିଟ୍ ସବୁ ଦେଖିବ — ପାଖାପାଖି ${beats}ଟା AI କଲ୍, କିଛି ମିନିଟ୍ ଲାଗିବ। ପଛପଟେ ଚାଲିବ।`,
    aiMovieScriptCheckShowReport: (fixes, beats) => `ରିପୋର୍ଟ ଦେଖ (${beats}ଟା ବିଟ୍‌ରେ ${fixes}ଟା ଫିକ୍ସ)`,
    aiMovieScriptCheckHideReport: 'ରିପୋର୍ଟ ଲୁଚା',
    aiMovieScriptCheckBeatLabel: (number, title) => `ବିଟ୍ ${number}: ${title ?? ''}`,
    aiMovieScriptCheckSceneLabel: (number) => `ସିନ୍ ${number}`,
    aiMovieScriptCheckBeatFailed: 'ଏ ବିଟ୍ ଚେକ୍ ହେଇପାରିଲାନି — ଆଉ ଥରେ ଚେକ୍ ଚଲା।',
    scriptEditStartButton: '✎ ସିନ୍ ଏଡିଟ୍ କର',
    scriptEditEditingNote: `ପେଜରେ ସିଧା ଏଡିଟ୍ କରୁଛୁ — ଟାଇପ୍ କର, ତା'ପରେ ସିନ୍ ତଳେ "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।`,
    scriptEditDoubleClickHint: 'ଏ ସିନ୍ ଏଡିଟ୍ କରିବାକୁ ଡବଲ୍-କ୍ଲିକ୍ କର',
    screenplayDownloadEpisode: (number) => `⬇ ଏପିସୋଡ୍ ${number} ଡାଉନଲୋଡ୍ କର`,
    screenplayDownloadAllEpisodes: '⬇ ସବୁ ଏପିସୋଡ୍ ଡାଉନଲୋଡ୍ କର',
    screenplayDownloadFilm: '⬇ ପୂରା ସ୍କ୍ରିପ୍ଟ ଡାଉନଲୋଡ୍ କର',
    approvalButtonEpisode: (n) => `⬇ ଏପିସୋଡ୍ ${n} — ଅନୁମୋଦନ ଫର୍ମାଟ୍ (Word)`,
    approvalButtonFilm: '⬇ ଅନୁମୋଦନ ଫର୍ମାଟ୍ (Word)',
    approvalButtonAll: '⬇ ସବୁ ଏପିସୋଡ୍ — ଅନୁମୋଦନ ଫର୍ମାଟ୍ (zip)',
    directorEpisode: (n) => `⬇ ଏପିସୋଡ୍ ${n} — Director Screenplay`,
    directorFilm: '⬇ Director Screenplay',
    directorAll: '⬇ ସବୁ ଏପିସୋଡ୍ — Director Screenplay',
    approvalRunning: (done, total) => (total ? `ପ୍ରସ୍ତୁତ ହେଉଛି… ${total} ମଧ୍ୟରୁ ${done} ଦୃଶ୍ୟ` : 'ପ୍ରସ୍ତୁତ ହେଉଛି…'),
    approvalReady: (name) => `✅ ଫାଇଲ୍ ପ୍ରସ୍ତୁତ — ${name} ସେଭ୍ କରିବାକୁ ଏଠାରେ ଦବାନ୍ତୁ`,
    syncConflict: (label, by) => `${label} ତୁମେ କାମ କରୁଥିବା ବେଳେ ${by || 'ଅନ୍ୟ ଜଣେ'} ବଦଳାଇଲେ। ତୁମ ଲେଖା ସୁରକ୍ଷିତ — ବାଛ:`,
    syncTakeTheirs: 'ତାଙ୍କ ସଂସ୍କରଣ ନିଅ',
    syncKeepMine: 'ମୋ ଲେଖା ରଖ',
    syncEditing: (who, where) => `${who} ${where} ଏଡିଟ୍ କରୁଛନ୍ତି`,
    syncEditingThis: (who) => `${who} ଏବେ ଏହି ସିନ୍ ଏଡିଟ୍ କରୁଛନ୍ତି`,
    sceneTagLabels: { change: 'ବଦଳାଅ', check: 'ଦେଖ', new: 'ନୂଆ ଲେଖ', done: 'ହୋଇଗଲା' },
    sceneTagPanelTitle: 'ଏହି ସିନ୍‌ରେ ନିଶାଣ ଲଗାଅ (ଲେଖକଙ୍କ ପାଇଁ)',
    sceneTagOpen: 'ନିଶାଣ',
    sceneToolsOpen: 'ଟୁଲ୍ସ',
    sceneToolsClose: 'ବନ୍ଦ',
    sceneTagNotePlaceholder: 'ଲେଖକଙ୍କ ପାଇଁ ନୋଟ୍ (ଇଚ୍ଛାଧୀନ)',
    sceneTagClear: 'ନିଶାଣ ହଟାଅ',
    sceneTagMarkDone: 'ହୋଇଗଲା',
    sceneTagDoneBy: (who) => `${who} କରିଛନ୍ତି`,
    tagOnlyTasks: (n) => `କେବଳ କାମ ଥିବା ସିନ୍ (${n})`,
    tagShowAll: 'ସବୁ ସିନ୍ ଦେଖାଅ',
    tagNext: '▶ ପରବର୍ତ୍ତୀ କାମ ଥିବା ସିନ୍',
    tagNoneLeft: 'ଏହି ଏପିସୋଡ୍‌ରେ ଆଉ କାମ ନାହିଁ।',
    approvalLost: 'ଫାଇଲ୍ ପ୍ରସ୍ତୁତ ହେଉଥିବା ବେଳେ ସର୍ଭର୍ ପୁଣି ଚାଲୁ ହେଲା। ଦୟାକରି ବଟନ୍ ଆଉଥରେ ଦବାନ୍ତୁ — ଯାହା ହୋଇସାରିଛି ତାହା ମନେ ଅଛି।',
    approvalNote: 'ଅନୁମୋଦନ ପାଇଁ, ସୁଟିଂ ପାଇଁ ନୁହେଁ। AI ପ୍ରତ୍ୟେକ ଦୃଶ୍ୟକୁ Hinglish ରେ କ୍ୟୁ ଲାଇନ୍ ସହ ଲେଖେ; ପ୍ରଥମ ଥର କିଛି ମିନିଟ୍ ଲାଗେ, ପରେ ଶୀଘ୍ର।',
    downloadFormatWord: 'Word',
    scriptRequestChangesWhileEditingNote: 'AI କୁ ବଦଳେଇବାକୁ କହିବୁ? ଆଗେ ତଳେ ତୋ ଏଡିଟ୍ ସେଭ୍ କର, ନ ହେଲେ ବାତିଲ୍ କର।',
    productionStatusLoadError: 'ପ୍ରଡକ୍ସନ୍ ଷ୍ଟାଟସ୍ ଲୋଡ୍ ହେଲାନି — ପେଜ୍ ରିଫ୍ରେସ୍ କରି ଆଉ ଥରେ ଦେଖ।',
    closeLabel: 'ବନ୍ଦ କର',
    voiceButtonLabel: 'ଏଠି କହ',
    voiceButtonHint: 'କହିବାକୁ ଏଠି ଟିପ',
    voiceTargetScene: (number) => `ସିନ୍ ${number} ରେ ଯିବ`,
    voiceListeningLabel: 'ଶୁଣୁଛି…',
    voiceListeningHint: 'କହ ଭାଇ — ଯେମିତି ଦେଖୁଛୁ ସେମିତି କହ। ଓଡ଼ିଆ, ହିନ୍ଦୀ ବା ଇଂରାଜୀ, ସବୁ ଚଳିବ।',
    voiceStopLabel: 'ସରିଲେ ଟିପ',
    voiceThinkingLabel: 'ଲେଖୁଛି…',
    voiceWritingLabel: 'ବୁଝିଗଲି — ସ୍କ୍ରିନପ୍ଲେ ଲାଇନ୍ ବନଉଛି…',
    voiceAdded: (count, transcript) => `ସିନ୍‌ରେ ${count}ଟା ଲାଇନ୍ ଯୋଡ଼ିଦେଲି। ମୁଁ ଶୁଣିଲି: “${transcript}”। ଠିକ୍ ନାହିଁ? ↶ ପଛକୁ ଫେର ଦବା।`,
    voiceChanged: (c, transcript, inEdit) => `${[c.rewrote ? 'ସିନ୍ ପୁଣି ଲେଖିଦେଲି' : null, c.added ? `${c.added}ଟା ଯୋଡ଼ିଲି` : null, c.changed ? `${c.changed}ଟା ବଦଳାଇଲି` : null, c.removed ? `${c.removed}ଟା ହଟାଇଲି` : null].filter(Boolean).join(', ')}। ମୁଁ ଶୁଣିଲି: “${transcript}”। ${inEdit ? 'ଠିକ୍ ଲାଗିଲେ "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।' : 'ଠିକ୍ ନାହିଁ? ↶ Undo ଦବା।'}`,
    voiceDeleteAsk: (number) => `ଭଏସ୍ ଏଜେଣ୍ଟ ସିନ୍ ${number} ହଟାଇବାକୁ ଚାହୁଁଛି। ହଟାଇବି?`,
    voiceDeleteKeep: 'ରଖ',
    voiceDeleteConfirm: 'ହଁ, ସିନ୍ ହଟାଅ',
    voiceMicBlocked: 'ତୋ କଥା ଶୁଣିପାରୁନି — ବ୍ରାଉଜରରେ ଏ ସାଇଟ୍ ପାଇଁ ମାଇକ୍ ଅନୁମତି ଦେ, ତା\'ପରେ ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    voiceNothingHeard: 'କିଛି ଶୁଣିପାରିଲିନି — ଆଉ ଥରେ ଟିକେ ଲମ୍ବା କରି କହ।',
    voiceTargetCursor: (number) => `ସିନ୍ ${number} ର ଏଡିଟ୍‌ରେ, ତୋ କର୍ସର୍ ଯେଉଁଠି ଅଛି ସେଠି ଲେଖିବି`,
    voiceAddedToEdit: (count, transcript) => `ତୋ ଏଡିଟ୍‌ରେ ${count}ଟା ଲାଇନ୍ ଯୋଡ଼ିଦେଲି (ଚମକୁଛି)। ମୁଁ ଶୁଣିଲି: “${transcript}”। ଠିକ୍ ଅଛି? "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।`,
    voiceDragHint: 'ମୋତେ ଯେଉଁଠି ଇଚ୍ଛା ଟାଣିନେ',
    voiceBlockedWhileBusy: 'ଟିକେ ରହ — AI ଏ ସ୍କ୍ରିପ୍ଟରେ ବ୍ୟସ୍ତ ଅଛି।',
    sceneUndoButton: '↶ ପଛକୁ ଫେର',
    sceneRedoButton: '↷ ପୁଣି ଆଗକୁ',
    sceneUndoHint: 'ଏ ସିନ୍ ଆଗରୁ ଯେମିତି ଥିଲା, ସେମିତି କରିଦେ',
    sceneRedoHint: 'ଏଇମାତ୍ର ଯାହା ପଛକୁ କଲୁ, ତାକୁ ଫେରେଇ ଆଣ',
    sceneManageTitle: 'ସିନ୍ ଯୋଡ଼ ବା ହଟା',
    sceneAddBeforeButton: '＋ ଆଗରେ ସିନ୍ ଯୋଡ଼',
    sceneAddAfterButton: '＋ ପରେ ସିନ୍ ଯୋଡ଼',
    sceneDeleteButton: '🗑 ଏ ସିନ୍ ଡିଲିଟ୍ କର',
    sceneDeleteConfirm: (number) => `ପକ୍କା ସିନ୍ ${number} ଡିଲିଟ୍ କରିବୁ? ଏହାର ସ୍କ୍ରିପ୍ଟ ଆଉ ଫେରିବନି, ଆଉ ପରର ସିନ୍ ସବୁ ଗୋଟେ ଲେଖାଏଁ ଆଗକୁ ଆସିବ।`,
    sceneNewTitle: (number) => `ନୂଆ ସିନ୍ ${number}`,
    sceneNewIntExtLabel: 'ଭିତରେ ନା ବାହାରେ?',
    sceneNewInt: 'INT (ଭିତରେ)',
    sceneNewExt: 'EXT (ବାହାରେ)',
    sceneNewLocationLabel: 'ଲୋକେସନ୍',
    sceneNewLocationPlaceholder: 'ଯେମିତି: ମନ୍ଦିର ବେଢ଼ା',
    sceneNewTimeLabel: 'ସମୟ',
    sceneNewTimeOptions: { DAY: 'ଦିନ', NIGHT: 'ରାତି', MORNING: 'ସକାଳ', EVENING: 'ସଞ୍ଜ' },
    sceneNewWhatLabel: "କ'ଣ ହୁଏ?",
    sceneNewWhatPlaceholder: "ଗୋଟେ ଦୁଇଟା ଲାଇନ୍: କିଏ ଅଛି, କ'ଣ ହୁଏ, କେମିତି ଶେଷ ହୁଏ",
    sceneNewMinutesLabel: 'ଲମ୍ବ (ମିନିଟ୍)',
    sceneNewWriteAiButton: 'ଯୋଡ଼ି AI କୁ ଲେଖିବାକୁ ଦେ',
    sceneNewBlankButton: 'ଖାଲି ଯୋଡ଼ (ମୁଁ ଲେଖିବି)',
    sceneNewCancelButton: 'ବାତିଲ୍',
    sceneNewSavingLabel: 'ଯୋଡ଼ୁଛି…',
    sceneNewNoteAfterChange: 'ଧ୍ୟାନ ଦେ: ପରର ସିନ୍ ନମ୍ବର ବଦଳିଯାଇଛି। ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍ ବା ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ଆଗରୁ ବନେଇଥିଲେ, ସେଗୁଡ଼ା ପୁଣି ଥରେ ଦେଖ।',
    scriptEditHeadingLabel: 'ସିନ୍ ହେଡିଂ',
    scriptEditCharacterPlaceholder: 'ଚରିତ୍ର',
    scriptEditParentheticalPlaceholder: '(ଆକ୍ଟିଂ ନୋଟ୍ — ଚାହିଁଲେ)',
    scriptEditLinePlaceholder: 'ଡାଇଲଗ୍…',
    scriptEditActionPlaceholder: 'ଆକ୍ସନ୍…',
    scriptEditActionShort: 'ଆକ୍ସନ୍',
    scriptEditDialogueShort: 'ଡାଇଲଗ୍',
    scriptEditAddActionButton: 'ତଳେ ଆକ୍ସନ୍ ଲାଇନ୍ ଯୋଡ଼',
    scriptEditAddDialogueButton: 'ତଳେ ଡାଇଲଗ୍ ଲାଇନ୍ ଯୋଡ଼',
    scriptEditRemoveButton: 'ଏ ଲାଇନ୍ ହଟେଇଦେ',
    scriptEditSubmitNote: `"ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା — AI ବନାନ, ଗ୍ରାମାର୍ ଆଉ ଭାଷା ଠିକ୍ କରିଦେବ (ଯେମିତି ହିନ୍ଦୀ ଭର୍ସନ୍‌ରେ ଇଂରାଜୀ ଟାଇପ୍ ହେଇଥିଲେ), ତୋ ଶବ୍ଦ ଆଉ ଘଟଣା ସେମିତି ରଖିବ, ଆଉ ଅନ୍ୟ ଭାଷାକୁ ବି ମେଳେଇଦେବ।`,
    scriptEditSubmitButton: 'ମୋ ଚେଞ୍ଜ ସେଭ୍ କର',
    scriptEditSubmittingLabel: 'ଟିକେ ରହ, ତୋ ସିନ୍ ଚେକ୍ କରୁଛି…',
    draftSavedNote: 'ଡ୍ରାଫ୍ଟ — ତୁମ ଲେଖା ସେଭ୍ ହୋଇଯାଇଛି। AI ର ବନାନ / ଗ୍ରାମାର୍ ଚେକ୍ ବାକି (ମୋ ଚେଞ୍ଜ ସେଭ୍ କର, କିମ୍ବା ଶେଷରେ ସବୁ ଚେଞ୍ଜ ସେଭ୍ କର)।',
    bgSavingNote: 'AI ଏହି ସିନ୍ ପଛରେ ଚେକ୍ କରୁଛି — ତୁମେ ଅନ୍ୟ ସିନ୍‌ରେ କାମ ଜାରି ରଖ।',
    bgSavingBusy: 'AI ଏବେ ବି ଏହି ସିନ୍ ଚେକ୍ କରୁଛି — ଟିକେ ପରେ ପୁଣି ଖୋଲ।',
    bgSaveFailed: 'ଏହି ସିନ୍‌ର AI ଚେକ୍ ସରିଲା ନାହିଁ; ତୁମ ଲେଖା ଡ୍ରାଫ୍ଟରେ ସୁରକ୍ଷିତ। ପୁଣି "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।',
    draftSaveFailed: 'ତୁମର ଶେଷ ଏଡିଟ୍ ଡ୍ରାଫ୍ଟରେ ସେଭ୍ ହେଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କର।',
    saveAllButton: (n) => `💾 ସବୁ ଚେଞ୍ଜ ସେଭ୍ କର (${n})`,
    saveAllRunning: (done, total) => `${total} ମଧ୍ୟରୁ ${done} ସିନ୍ ପଛରେ ଚେକ୍ ହେଉଛି…`,
    saveAllNote: 'ତୁମ ଏଡିଟ୍ ଆଗରୁ ଡ୍ରାଫ୍ଟରେ ସେଭ୍। ଏହା ସବୁ ଉପରେ AI ର ବନାନ / ଗ୍ରାମାର୍ / ଭାଷା ଚେକ୍ ପଛରେ ଚଳାଏ — ସେତେବେଳେ ତୁମେ କାମ କର।',
    scriptEditFixesTitle: "AI କ'ଣ ଠିକ୍ କଲା",
    scriptEditNoFixesNote: 'ସବୁ ଠିକ୍ ଅଛି — କିଛି ଠିକ୍ କରିବାକୁ ପଡ଼ିଲାନି।',
    aiMovieStageNotOpenYetNote: 'ଆଗ ଷ୍ଟେପ୍ ଅପ୍ରୁଭ୍ କଲେ ଏଇଟା ଖୋଲିବ।',
    scriptScenesTitle: 'ସିନ୍ ସବୁ',
    scriptEpisodeScenesTitle: (n) => `ଏପିସୋଡ୍ ${n} ସିନ୍ ସବୁ`,
    scriptSelectedSceneTitle: (number) => `ସିନ୍ ${number}`,
    scriptAiWritingLabel: 'AI ଲେଖୁଛି… ଟିକେ ରହ',
    aiMovieShortDuration: (minutes) => aiMovieDurationText(minutes, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍'),
    scriptThemeLight: '☀ ଲାଇଟ୍',
    sceneMenuEdit: '✎ ସିନ୍ ଏଡିଟ୍',
    sceneMenuHeading: '🏷 ହେଡିଂ ବଦଳାଅ (INT/EXT, ଜାଗା, ସମୟ)',
    sceneMenuDuplicate: '⧉ ସିନ୍ କପି କର',
    sceneMenuUp: '↑ ଉପରକୁ ନିଅ',
    sceneMenuDown: '↓ ତଳକୁ ନିଅ',
    sceneMenuDelete: '🗑 ସିନ୍ ହଟାଅ',
    sceneMenuMore: 'ସିନ୍ ଅପ୍ସନ୍',
    sceneDragHint: 'ସିନ୍ ଘୁଞ୍ଚାଇବାକୁ ଟାଣ। ଆହୁରି ପାଇଁ ରାଇଟ୍-କ୍ଲିକ୍।',
    headingFormIntExt: 'INT / EXT',
    headingFormPlace: 'ଜାଗା',
    headingFormTime: 'ସମୟ (DAY, NIGHT …)',
    headingFormSave: 'ହେଡିଂ ସେଭ୍ କର',
    headingClickHint: 'INT/EXT, ଜାଗା କିମ୍ବା ସମୟ ବଦଳାଇବାକୁ କ୍ଲିକ୍ କର',
    sceneMultiButton: '＋ ଅନେକ ସିନ୍ ଯୋଡ଼',
    sceneMultiTitle: 'ଅନେକ ସିନ୍ ଯୋଡ଼',
    sceneMultiHint: 'ପ୍ରତ୍ୟେକ ସିନ୍‌ରେ କ’ଣ ହେଉଛି ଲେଖ — ଏକ ସିନ୍ ପାଇଁ ଏକ ଅନୁଚ୍ଛେଦ (ମଝିରେ ଖାଲି ଲାଇନ୍), କିମ୍ବା 1. 2. 3. ନମ୍ବର ଦିଅ। ପ୍ରତ୍ୟେକ ସିନ୍ ତୁ ଯାହା ଲେଖିଛୁ କେବଳ ସେତିକିରେ ଲେଖାଯିବ। INT/EXT, ଜାଗା, ସମୟ ନିଜେ ବାହାରିବ, ପରେ ବଦଳାଇ ହେବ।',
    sceneMultiPlaceholder: '1. ଚାରି ବନ୍ଧୁ ଜିପ୍‌ରେ ମହଲ ଫାଟକରେ ପହଞ୍ଚିଲେ।\n\n2. ଫାଟକ ବନ୍ଦ; ରୋହନ କାନ୍ଥ ଉପରେ ଚଢ଼ିଲା।\n\n3. …',
    sceneMultiWhereLabel: 'କେଉଁଠି',
    sceneMultiWhere: { after: 'ବାଛିଥିବା ସିନ୍ ପରେ', before: 'ବାଛିଥିବା ସିନ୍ ଆଗରେ', end: 'ଶେଷରେ' },
    sceneMultiCount: (n) => (n === 0 ? 'ଏପର୍ଯ୍ୟନ୍ତ ସିନ୍ ନାହିଁ' : `${n}ଟି ସିନ୍ ମିଳିଲା`),
    sceneMultiGo: (n) => `${n}ଟି ସିନ୍ ତିଆରି କରି ଲେଖ`,
    sceneMultiPlanning: 'ତୁମର ବର୍ଣ୍ଣନା ପଢ଼ୁଛି…',
    sceneMultiWorking: (i, n) => `${n}ରୁ ${i} ନମ୍ବର ସିନ୍ ଲେଖୁଛି…`,
    sceneImportButton: '📥 Word ଫାଇଲରୁ ଏପିସୋଡ୍ ଆମଦାନି',
    sceneImportTitle: 'Word ଫାଇଲରୁ ଏପିସୋଡ୍ ଆମଦାନି',
    sceneImportHint: 'ସମ୍ପୂର୍ଣ୍ଣ ସ୍କ୍ରିନପ୍ଲେକୁ Word (.docx) କିମ୍ବା text ଫାଇଲ୍ ଭାବେ ଅପଲୋଡ୍ କରନ୍ତୁ। ବଦଳାଇବାକୁ ଥିବା ଏପିସୋଡ୍‌ଗୁଡ଼ିକୁ ଟିକ୍ କରନ୍ତୁ। ଓଡ଼ିଆ ପାଇଁ PDF ଠିକ୍ ପଢ଼ାଯାଏ ନାହିଁ — Word ଫାଇଲ୍ ଦିଅନ୍ତୁ। କିଛି ହଜିବ ନାହିଁ: ↩ ଏହି ଆମଦାନି ପଛକୁ ନିଅ ଦବାଇଲେ ପୁରୁଣା ସଂସ୍କରଣ ଫେରିଆସିବ।',
    sceneImportPick: 'Word ଫାଇଲ୍ ବାଛନ୍ତୁ',
    sceneImportReading: 'ଫାଇଲ୍ ପଢ଼ାଯାଉଛି…',
    sceneImportEpisode: (e) => `ଏପିସୋଡ୍ ${e.number}${e.title ? ` — ${e.title}` : ''}: ${e.sceneCount} ଦୃଶ୍ୟ, ${e.minutes} ମିନିଟ୍`,
    sceneImportNow: (n) => `(ଏବେ ${n} ଦୃଶ୍ୟ)`,
    sceneImportMissing: '(ଏହି ଏପିସୋଡ୍ ପ୍ରୋଜେକ୍ଟରେ ନାହିଁ — ଛାଡ଼ି ଦିଆଯିବ)',
    sceneImportGo: (n) => `${n} ଏପିସୋଡ୍ ଫାଇଲ୍ ଅନୁସାରେ ବଦଳାଅ`,
    sceneImportDone: (n) => `ହୋଇଗଲା — ${n} ଏପିସୋଡ୍ ବଦଳିଲା। ଠିକ୍ ନହେଲେ Undo ଦବାନ୍ତୁ।`,
    sceneImportUndo: '↩ ଏହି ଆମଦାନି ପଛକୁ ନିଅ',
    sceneImportUndone: 'ପୁରୁଣା ସଂସ୍କରଣ ଫେରିଆସିଲା।',
    sceneImportWarnSchedule: 'ଆଉ ନଥିବା ଦୃଶ୍ୟଗୁଡ଼ିକ ସୁଟିଂ ସୂଚୀରୁ ହଟାଯିବ।',
    sceneRenameButton: '🔁 ଚରିତ୍ର ନାମ ସବୁଠି ବଦଳାଅ',
    sceneRenameTitle: 'ପୂରା ସ୍କ୍ରିପ୍ଟରେ ଚରିତ୍ରର ନାମ ବଦଳାଅ',
    sceneRenameHint: 'ପ୍ରତ୍ୟେକ ସିନ୍‌ରେ ନାମ ବଦଳେ: କିଏ କହୁଛି, ଆକ୍ସନ୍ ଲାଇନ୍, ଡାଇଲଗ୍ ଓ ଆକ୍ଟିଂ ନୋଟ୍ ଭିତରେ ମଧ୍ୟ। କେବଳ ପୂରା ନାମ ବଦଳେ (SULA, SULATA ନୁହେଁ)। ପ୍ରତ୍ୟେକ ସିନ୍ ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ ହୁଏ, ତେଣୁ ↶ Undo ଚାଲେ।',
    sceneRenameFrom: 'ପୁରୁଣା ନାମ',
    sceneRenameTo: 'ନୂଆ ନାମ',
    sceneRenameCheck: 'ଯାଞ୍ଚ କର',
    sceneRenameFound: (r) => (r.scenes === 0 && r.outlineLines === 0 ? 'ଏହି ନାମ ସ୍କ୍ରିପ୍ଟରେ ମିଳିଲା ନାହିଁ।' : `${r.scenes}ଟି ସିନ୍‌ରେ ମିଳିଲା: ${r.speakerLines}ଟି କହିବା ଲାଇନ୍, ଲେଖା ଭିତରେ ${r.mentions}ଟି, ସିନ୍ ଆଉଟ୍‌ଲାଇନ୍‌ରେ ${r.outlineLines}ଟି।`),
    sceneRenameGo: 'ସବୁଠି ବଦଳାଅ',
    sceneRenameDone: (r, to) => `ହେଇଗଲା — ${r.scenes}ଟି ସିନ୍‌ରେ ନାମ ଏବେ ${to}। (ଚରିତ୍ର ସିଟ୍ ଓ କାଷ୍ଟିଂରେ ପୁରୁଣା ନାମ ରହିବ, ସେଠି ବଦଳାଅ।)`,
    editModeOn: '✏ ଏଡିଟ୍ ମୋଡ୍',
    scriptToolbarLang: 'or',
    pageZoomLabel: 'ପେଜ୍ ଜୁମ୍',
    pageZoomOut: 'ପେଜ୍ ଛୋଟ କର',
    pageZoomIn: 'ପେଜ୍ ବଡ଼ କର',
    pageZoomReset: '୧୦୦%କୁ ଫେର',
    editSaveFirst: 'ଆଗେ ଏହି ସିନ୍ ସେଭ୍ କର କିମ୍ବା ବାତିଲ୍ କର।',
    editModeOff: '✕ ଏଡିଟ୍ ମୋଡ୍ ବନ୍ଦ',
    editModeHint: 'ଏଡିଟ୍ ମୋଡ୍ — ପୂରା ସ୍କ୍ରିନ୍। ବାହାରିବାକୁ Esc କିମ୍ବା ✕ ଦବାଅ।',
    episodeRenameButton: 'ନାମ ବଦଳାଅ',
    episodeRenameSave: 'ନାମ ସେଭ୍ କର',
    episodeRenameCancel: 'ବାତିଲ୍',
    episodeRenameLabel: 'ଏପିସୋଡ୍ ନାମ',
    scriptThemeDark: '☾ ଡାର୍କ',
    aiMovieBeatNarrationNote: 'ଏ ବିଟ୍‌ର ସବୁ ସିନ୍ ଦେଇ କ୍ରମରେ ଚାଲୁଥିବା ଗୋଟେ ଲଗାତାର ନେରେଟର୍ ଭଏସ୍-ଓଭର ଲେଖିଦେବ। ଆଗରୁ ଲେଖା ହେଇଥିବା ଡାଇଲଗ୍ ସେମିତି ରହିବ।',
    aiMovieBeatNarrationPlaceholder: `ଏ ବିଟ୍‌ରେ ନେରେସନ୍ କ'ଣ କହିବ ଲେଖ, ଯେମିତି "ଯୁଦ୍ଧ ଆଉ ପ୍ରଦୂଷଣ କେମିତି ପୃଥିବୀକୁ ଖାଲି କରିଦେଲା, ଲୋକେ କଲୋନିକୁ ଚାଲିଗଲେ, ଆଉ ଖାଲି ଭଗବାନ ଆଉ ମନ୍ଦିର ରହିଗଲେ — ନେରେଟର୍ କହୁଛି।"`,
    aiMovieBeatNarrationSubmitButton: 'ନେରେସନ୍ ଲେଖିଦେ',
    aiMovieBeatNarrationProgress: (scene, total) => `ନେରେସନ୍ ଲେଖୁଛି — ସିନ୍ ${scene} / ${total}…`,
    aiMovieBeatNarrationSceneError: (scene, message) => `ସିନ୍ ${scene}: ${message}`,
    aiMovieDialogueSubmitButton: 'ଡାଇଲଗ୍ ଲେଖିଦେ',
    aiMovieWritingDialogueLabel: 'ଲେଖୁଛି…',
    aiMovieNoDialogueNeededNote: 'ଏ ସିନ୍‌ରେ ଡାଇଲଗ୍ ଦରକାର ନାହିଁ।',
    formatQuestion: "ତେବେ କ'ଣ ବନେଇବା — ଫିଲ୍ମ, ୱେବ୍ ସିରିଜ୍ ନା ଭର୍ଟିକାଲ୍ ଡ୍ରାମା?",
    filmOption: 'ଫିଲ୍ମ',
    seriesOption: 'ୱେବ୍ ସିରିଜ୍',
    verticalDramaOption: 'ଭର୍ଟିକାଲ୍ ଡ୍ରାମା',
    episodeCountLabel: 'କେତୋଟି ଏପିସୋଡ୍?',
    episodeMinutesLabel: 'ଏପିସୋଡ୍ ପିଛା ମିନିଟ୍',
    runtimeMinutesLabel: 'ମୋଟ ଲମ୍ବ (ମିନିଟ୍)',
    buildPitchDeck: 'ପିଚ୍ ଡେକ୍ ବନେଇଦେ',
    buildingPitchDeck: 'ଟିକେ ରହ, ପିଚ୍ ଡେକ୍ ବନଉଛି…',
    cancel: 'ବାତିଲ୍',
    storyHeading: 'ଗପ',
    premise: 'ସିନୋପସିସ୍',
    toneGenre: 'ଟୋନ୍ / ଜନର୍',
    targetAudience: 'କାହା ପାଇଁ',
    highlightsHeading: 'ଏଇଟା କାହିଁକି ଖାସ୍',
    sponsorshipAngleHeading: 'ସ୍ପନ୍ସରସିପ୍ ଆଙ୍ଗଲ୍',
    majorCharactersHeading: 'ମୁଖ୍ୟ ଚରିତ୍ର',
    emotionalCoreLabel: 'ଇମୋସନାଲ୍ କୋର୍',
    conflictLabel: 'କନଫ୍ଲିକ୍ଟ',
    exportAsPdf: 'ପ୍ରେଜେଣ୍ଟେସନ୍ ଡାଉନଲୋଡ୍ କର',
    formatFilm: 'ଫିଚର୍ ଫିଲ୍ମ',
    formatSeries: (count, minutes) => `ୱେବ୍ ସିରିଜ୍ · ${count} ଏପିସୋଡ୍ × ${minutes} ମିନିଟ୍ ଲେଖାଏଁ`,
    formatVertical: (count, minutes) => `ଭର୍ଟିକାଲ୍ ଡ୍ରାମା · ${count} ଏପିସୋଡ୍ × ${minutes} ମିନିଟ୍ ଲେଖାଏଁ`,
    formatFilmMinutes: (minutes) => `${minutes} ମିନିଟ୍`,
    formatChangeButton: '✎ ଫର୍ମାଟ୍ / ଲମ୍ବ ବଦଳା',
    formatEditorHeading: 'ଫର୍ମାଟ୍ କି ଲମ୍ବ ବଦଳା',
    formatEditorIntro: 'ଖାଲି ଲମ୍ବ ବଦଳାଉଛୁ? ମୁଁ ଏଇଠି ଅପଡେଟ୍ କରିଦେବି। ଫିଲ୍ମ ↔ ସିରିଜ୍ (କି ଏପିସୋଡ୍ ସଂଖ୍ୟା) ବଦଳାଉଛୁ? ମୁଁ ଅଲଗା କପି ବନେଇବି, ଏଇଟା ଯେମିତି ଅଛି ସେମିତି ରହିବ।',
    formatTypeFilm: '🎬 ଫିଲ୍ମ',
    formatTypeSeries: '📺 ୱେବ୍ ସିରିଜ୍',
    formatTypeVertical: '📱 ଭର୍ଟିକାଲ୍ ଡ୍ରାମା',
    formatRuntimeLabel: 'ଫିଲ୍ମ କେତେ ମିନିଟ୍',
    formatEpisodeCountLabel: 'କେତୋଟି ଏପିସୋଡ୍',
    formatEpisodeMinutesLabel: 'ଏପିସୋଡ୍ ପିଛା ମିନିଟ୍',
    formatSaveButton: 'ସେଭ୍ କର',
    formatMakeCopyButton: 'ନୂଆ କପି ବନା',
    formatSaving: 'ସେଭ୍ ହେଉଛି…',
    formatCopying: 'କପି ବନଉଛି — ନୂଆ ଏପିସୋଡ୍ ଲିଷ୍ଟ ଲେଖୁଛି, ଟିକେ ରହ ଭାଇ…',
    formatInvalid: 'ନମ୍ବର ଠିକ୍ ଲାଗୁନି — ଲମ୍ବ ଆଉ ଏପିସୋଡ୍ ଟିକେ ଦେଖ।',
    formatCopyConfirm: (title) => `ଏଇଟା ନୂଆ ପ୍ରୋଜେକ୍ଟ "${title}" ବନେଇବ — ସେଇ ଆଇଡିଆ, ଗପ ଆଉ ଚରିତ୍ର ସହ। ଢାଞ୍ଚାରୁ ସ୍କ୍ରିନପ୍ଲେ ଯାଏଁ ନୂଆ ଫର୍ମାଟ୍ ପାଇଁ ପୁଣି ବନିବ। ଏଇ ପ୍ରୋଜେକ୍ଟ ଯେମିତି ଅଛି ସେମିତି ରହିବ। କରିବି?`,
    formatCopyDone: 'ହେଇଗଲା! ତୁ ଏବେ ନୂଆ କପିରେ ଅଛୁ।',
    formatUpdatedNote: 'ଲମ୍ବ ଅପଡେଟ୍ ହେଇଗଲା। ଏଯାଏଁ କିଛି ପୁଣି ଲେଖା ହେଇନି — ନୂଆ ଲମ୍ବରେ ଫିଟ୍ କରିବାକୁ AI କେଉଁଠୁ ପୁଣି ପ୍ଲାନ୍ କରିବ ବାଛ:',
    formatReplanStructure: 'ଢାଞ୍ଚାରୁ ପୁଣି ପ୍ଲାନ୍ କର',
    formatReplanBitSheet: 'ବିଟ୍ ସିଟ୍‌ରୁ ପୁଣି ପ୍ଲାନ୍ କର',
    formatReplanSceneList: 'ସିନ୍ ଲିଷ୍ଟରୁ ପୁଣି ପ୍ଲାନ୍ କର',
    formatReplanLater: 'ପରେ କରିବି',
    formatReplanConfirm: 'ଧ୍ୟାନ ଦେ: ଏଇ ଷ୍ଟେଜ୍ ପରର ସବୁକିଛି ପୁଣି ବନିବ — ଏ ପ୍ରୋଜେକ୍ଟରେ ଏଯାଏଁ ଲେଖା ସ୍କ୍ରିନପ୍ଲେ ବି। କରିବି?',
    episodeBreakdown: 'ଏପିସୋଡ୍ ଅନୁସାରେ',
    episodeLabel: 'ଏପିସୋଡ୍',
    hookLabel: 'ହୁକ୍',
    genericError: 'ଆରେ, କିଛି ଗଡ଼ବଡ଼ ହେଇଗଲା। ଟିକେ ରହି ଆଉ ଥରେ ଚେଷ୍ଟା କର।',
    longRequestConnectionLost: 'ଉତ୍ତର ଆସିବା ଆଗରୁ ସଂଯୋଗ କଟିଗଲା (ଫୋନ୍‌ରେ ଲମ୍ବା କାମରେ ଏମିତି ହୋଇପାରେ)। ସର୍ଭର ହୁଏତ ତୁମ ପ୍ରୋଜେକ୍ଟ ବନେଇ ସାରିଥାଇପାରେ — ଆଉଥରେ ଚେଷ୍ଟା କରିବା ଆଗରୁ ମେନୁରେ ତୁମ ପ୍ରୋଜେକ୍ଟ ତାଲିକା ଦେଖ। ତୁମ ଲେଖା ବକ୍ସରେ ଅଛି।',
    breakdownTimedOutError: 'ଏ ସ୍କ୍ରିପ୍ଟ ଆନାଲାଇଜ୍ କରିବାକୁ ବହୁତ ବେଶି ସମୟ ଲାଗୁଛି ଭାଇ। ବୋଧହୁଏ ପଛରେ ଏବେ ବି ଚାଲୁଛି — କିଛି ମିନିଟ୍ ପରେ ପୁଣି ଦେଖ, ନହେଲେ ପେଜ୍ ରିଫ୍ରେସ୍ କର।',
    screenplayUploadedToast: 'ସ୍କ୍ରିନପ୍ଲେ ଅପଲୋଡ୍ ହେଇଗଲା! ଏବେ ବ୍ରେକଡାଉନ୍ (ଚରିତ୍ର, ପ୍ରପ୍ସ, ଲୋକେସନ୍ ଆଉ ବାକି ସବୁ) ପାଇଁ ତଳେ "ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍ କର" ଦବା।',
    missingCharacterNamePlaceholder: 'କିଏ ଛାଡ଼ିଗଲା କି? ନାଁ ଲେଖ…',
    addMissingCharacterButton: 'ଚରିତ୍ର ଯୋଡ଼',
    addingCharacterLabel: 'ଯୋଡ଼ୁଛି…',
    ageLabel: 'ବୟସ',
    genderMaleLabel: 'ପୁରୁଷ',
    genderFemaleLabel: 'ମହିଳା',
    languageNames: { or: 'ଓଡ଼ିଆ', hi: 'ହିନ୍ଦୀ', en: 'ଇଂରାଜୀ' },
    actionLanguageLabel: 'ଆକ୍ସନ୍ ଲାଇନ୍',
    languageChangeButton: '🌐 ଭାଷା ବଦଳା',
    languageChangeTitle: 'ଭାଷା ବଦଳା',
    languageDialogueLabel: 'ଡାଇଲଗ୍ କେଉଁ ଭାଷାରେ',
    languageActionLabel: 'ଆକ୍ସନ୍ ଲାଇନ୍ କେଉଁ ଭାଷାରେ',
    languageScopeLabel: 'କେଉଁଠି କରିବି',
    languageScopeScene: (number) => `ଖାଲି ସିନ୍ ${number}`,
    languageScopeEpisode: 'ଏଇ ପୁରା ଏପିସୋଡ୍',
    languageScopeAll: 'ପୁରା ସ୍କ୍ରିନପ୍ଲେ',
    languageChangeNote: 'ସେଇ ଗପ, ସେଇ ଲାଇନ୍ — AI ଖାଲି ତୁ ବାଛିଥିବା ଭାଷାରେ ସହଜରେ କହିବ। ପ୍ରତି ସିନ୍ ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ ହେବ, ତେଣୁ ↶ ପଛକୁ ଫେର ଦବେଇଲେ ପୁରୁଣାଟା ଫେରିବ।',
    languageChangeStartButton: 'ବଦଳେଇଦେ',
    languageChangeConfirm: (scope, dialogue, action) => `${scope}: ଡାଇଲଗ୍ ${dialogue}ରେ, ଆକ୍ସନ୍ ଲାଇନ୍ ${action}ରେ। ସେଠି ଲେଖା ସବୁ ସିନ୍ ପୁଣି ଲେଖାହେବ (ପ୍ରତିଟା ଅଲଗା ଅଲଗା ପଛକୁ ଫେରେଇ ହେବ)। କରିବି?`,
    languageChangeRunning: (done, total) => `ଭାଷା ବଦଳୁଛି… ${done} / ${total} ସିନ୍`,
    languageChangeDone: (count) => (count === 0 ? 'ବଦଳେଇବାକୁ କିଛି ନାହିଁ — ଆଗରୁ ସେଇ ଭାଷାରେ ଅଛି।' : `ହେଇଗଲା ଭାଇ! ${count}ଟା ସିନ୍ ପୁଣି ଲେଖାହେଲା। କୌଣସିଟା ପସନ୍ଦ ନୁହେଁ? ସେଇ ସିନ୍‌ରେ ↶ ପଛକୁ ଫେର ଦବା।`),
    languageChangeDoneWithFailures: (count, failed) => `${count}ଟା ସିନ୍ ପୁଣି ଲେଖାହେଲା, କିନ୍ତୁ ${failed}ଟା ହେଲାନି — ସେଗୁଡ଼ା ଆଉ ଥରେ କର।`,
    languageChangeWhileEditingNote: 'ଆଗେ ତୋ ଏଡିଟ୍ ସେଭ୍ କର ବା ବାତିଲ୍ କର, ତା\'ପରେ ଭାଷା ବଦଳା।',
    breakdownLocationEnPlaceholder: 'ଲୋକେସନ୍ (ଇଂରାଜୀରେ ଲେଖ)',
    breakdownNotesEnPlaceholder: 'ନୋଟ୍ (ଇଂରାଜୀରେ ଲେଖ)',
    breakdownLabelPlaceholder: 'ନାମ',
    clapboardYearPlaceholder: 'ବର୍ଷ',
    unspecifiedLabel: 'ଠିକ୍ ହେଇନି',
    directorOverviewHeading: 'ପ୍ରଡକ୍ସନ୍ କେମିତି ଚାଲିଛି',
    directorOverviewCastLabel: 'କାଷ୍ଟ',
    directorOverviewLocationsLabel: 'ଲୋକେସନ୍',
    directorOverviewCrewLabel: 'କ୍ରୁ',
    directorOverviewScenesLabel: 'ସୁଟିଂ କେତେ ହେଲା',
    directorOverviewAllCastFinalized: 'ସବୁ ଚରିତ୍ର କାଷ୍ଟ ହେଇଗଲା — କିଛି ବାକି ନାହିଁ!',
    directorOverviewPendingCastNote: 'ଏମାନଙ୍କୁ ଏଯାଏଁ କାଷ୍ଟ କରିନୁ:',
    directorOverviewAllLocationsFinalized: 'ସବୁ ଲୋକେସନ୍ କନଫର୍ମ ହେଇଗଲା — କିଛି ବାକି ନାହିଁ!',
    directorOverviewPendingLocationsNote: 'ଏ ଲୋକେସନ୍ ସବୁ ଏଯାଏଁ କନଫର୍ମ ହେଇନି:',
    directorOverviewNoCrewNote: 'ଏଯାଏଁ କୌଣସି କ୍ରୁ ଯୋଡ଼ିନୁ।',
    shotLabel: 'ସୁଟ୍ ହେଇଗଲା',
    pendingLabel: 'ବାକି ଅଛି',
    showDetailsButton: 'ସିନ୍ ଅନୁସାରେ ଦେଖ',
    hideDetailsButton: 'ସିନ୍ ଅନୁସାରେ ଲୁଚା',
    loadingOverviewLabel: 'ପ୍ରଡକ୍ସନ୍ ଷ୍ଟାଟସ୍ ଲୋଡ୍ ହେଉଛି…',
    findMissingCharactersButton: 'ଛାଡ଼ିଯାଇଥିବା ଚରିତ୍ର ଖୋଜ',
    findingMissingCharactersLabel: 'ସ୍କ୍ରିପ୍ଟ ସ୍କାନ୍ କରୁଛି…',
    findMissingCharactersHint: 'ପୁରା ସ୍କ୍ରିପ୍ଟ ପୁଣି ଭଲକରି ସ୍କାନ୍ କରି, ସ୍କ୍ରିନ୍‌ରେ ଥିବା କିନ୍ତୁ ଏ ଲିଷ୍ଟରେ ନଥିବା ଚରିତ୍ରଙ୍କୁ ଯୋଡ଼ିଦେବ — ଯିଏ କଥା କୁହେନି ସେମାନଙ୍କୁ ବି। ଆଗରୁ ଥିବା କିଛି ହଟେଇବନି କି ବଦଳେଇବନି। ନାଁ ନଥିବା ଏକ୍ସଟ୍ରା/ଭିଡ଼ ବାଦ୍ ପଡ଼ିବ।',
    foundMissingCharactersLabel: 'ମିଳିଲା, ଯୋଡ଼ିଦେଲି',
    noMissingCharactersFoundLabel: 'କେହି ଛାଡ଼ିଯାଇନାହାନ୍ତି — ସ୍କ୍ରିନ୍‌ରେ ଦେଖାଯାଉଥିବା ସମସ୍ତେ କାଷ୍ଟ ଲିଷ୍ଟରେ ଅଛନ୍ତି।',
    classifyCastCategoriesButton: 'କାଷ୍ଟ ଭାଗ କର',
    classifyingCastCategoriesLabel: 'ଭାଗ କରୁଛି…',
    classifyCastCategoriesHint: 'ପୁରା ସ୍କ୍ରିପ୍ଟ ସ୍କାନ୍ କରି ସବୁ ଚରିତ୍ରଙ୍କୁ ଗ୍ରୁପ୍‌ରେ ଭାଗ କରିବ: ଲିଡ୍, ସାଇଡ୍‌କିକ୍, ଏକ୍ସଟ୍ରା/ଜୁନିଅର୍ (ସବୁ ଡାଇଲଗ୍ ଥିବା ରୋଲ୍, ଗପରେ କିଏ କେତେ ଜରୁରୀ ସେଇ ହିସାବରେ), ନହେଲେ ନନ୍-ସ୍ପିକିଙ୍ଗ୍ (ଅଛନ୍ତି କିନ୍ତୁ ଚୁପ୍, ନହେଲେ ଖାଲି ସ୍ୱର ଶୁଣାଯାଏ)।',
    castCategorySpeakingLabel: 'ଡାଇଲଗ୍ ଥିବା / ଲିଡ୍ ଆର୍ଟିଷ୍ଟ',
    castCategoryActionOnlyLabel: 'ଖାଲି ଆକ୍ସନ୍ (ଡାଇଲଗ୍ ନାହିଁ)',
    castCategoryOffScreenLabel: 'ଅଫ୍-ସ୍କ୍ରିନ୍ / ଖାଲି ଭଏସ୍ (ସେଟ୍‌କୁ ଡାକିବା ଦରକାର ନାହିଁ)',
    castCategoryUnclassifiedLabel: 'ଏଯାଏଁ ଭାଗ ହେଇନି',
    castTierLeadLabel: 'ଲିଡ୍ ଚରିତ୍ର (Lead)',
    castTierSidekickLabel: 'ସାଇଡ୍‌କିକ୍ (Sidekick)',
    castTierExtraLabel: 'ଏକ୍ସଟ୍ରା / ଜୁନିଅର୍ ଆର୍ଟିଷ୍ଟ',
    castTierNonSpeakingLabel: 'ନନ୍-ସ୍ପିକିଙ୍ଗ୍ ଚରିତ୍ର',
    classifyEpisodeNumbersButton: 'ଏପିସୋଡ୍ ନମ୍ବର ଟ୍ୟାଗ୍ କର',
    classifyingEpisodeNumbersLabel: 'ଏପିସୋଡ୍ ଟ୍ୟାଗ୍ କରୁଛି…',
    classifyEpisodeNumbersHint: 'ପୁରା ସ୍କ୍ରିପ୍ଟ ସ୍କାନ୍ କରି ଦେଖିବ ସବୁ ଚରିତ୍ର, ଲୋକେସନ୍, ପ୍ରପ୍, ପୋଷାକ ଆଉ ଆର୍ଟ ଡିପାର୍ଟମେଣ୍ଟ ଜିନିଷ କେଉଁ ଏପିସୋଡ୍‌ରେ ଆସୁଛି, ଆଉ ତାହା ଲେଖିରଖିବ।',
    episodeNumbersPrefix: 'Ep',
    juniorArtistCoordinatorHeading: 'ଜୁନିଅର୍ ଆର୍ଟିଷ୍ଟ କୋଅର୍ଡିନେଟର୍',
    juniorArtistCoordinatorHint: 'ଏଠି ଖାଲି ଗୋଟେ କୋଅର୍ଡିନେଟର୍ ଯୋଡ଼, ତଳର ସବୁ ଏକ୍ସଟ୍ରା/ଜୁନିଅର୍ ଚରିତ୍ର କାଷ୍ଟ ହେଇଗଲା ବୋଲି ଧରାଯିବ — ଗୋଟେ ଗୋଟେ କରି କାଷ୍ଟ କରିବା ଦରକାର ନାହିଁ।',
    approveButton: 'ଅପ୍ରୁଭ୍ କର',
    requestChangesButton: 'AI କୁ ବଦଳେଇବାକୁ କହ',
    approvedBadge: '✅ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    changesRequestedBadge: 'ତୋ ନୋଟ୍ ଅନୁସାରେ ବଦଳେଇଲି:',
    feedbackPlaceholder: `କ'ଣ ବଦଳେଇବି କହ? ଯେମିତି "ଟୋନ୍ ଟିକେ ଡାର୍କ କର" ନହେଲେ "ଦର୍ଶକ ଟିକେ କମ୍ ବୟସର ହେଉ"`,
    submitFeedback: 'ଚାଲ, ପୁଣି ଲେଖ',
    submittingFeedback: 'ପୁଣି ଲେଖୁଛି…',
    generateThreeAct: 'ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା ବନେଇଦେ',
    generatingThreeAct: 'ଟିକେ ରହ, ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା ବନଉଛି…',
    threeActHeading: 'ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା',
    controllingIdeaLabel: 'ଥିମ୍:',
    structureModelLabel: 'ଢାଞ୍ଚା:',
    structureModelNames: {
      three_act: 'ତିନି-ଆକ୍ଟ',
      five_act: 'ପାଞ୍ଚ-ଆକ୍ଟ',
      heros_journey: "ହିରୋର ଯାତ୍ରା (Hero's Journey)",
      kishotenketsu: 'କିଶୋତେନକେତ୍ସୁ (ଚାରି ଭାଗ, ଗୋଟେ ଟ୍ୱିଷ୍ଟ ସହ)',
      non_linear: 'ଆଗପଛ ଗପ (Non-linear)',
      ensemble: 'ଅନେକ ହିରୋ (Ensemble)',
      real_time: 'ରିଅଲ୍-ଟାଇମ୍',
    },
    setupLabel: 'ଆକ୍ଟ 1: ସେଟଅପ୍',
    confrontationLabel: 'ଆକ୍ଟ 2: ଟକ୍କର',
    resolutionLabel: 'ଆକ୍ଟ 3: ସମାଧାନ',
    lockButton: 'ଢାଞ୍ଚା ଲକ୍ କର',
    lockedBadge: '🔒 ଲକ୍ ହେଇଗଲା',
    structureFeedbackPlaceholder: 'କ\'ଣ ବଦଳେଇବା? ଯେମିତି: "ଆକ୍ଟ 2 ରେ ଗୋଟେ ଟ୍ୱିଷ୍ଟ ପକା" କି "ଶେଷଟା ବହୁତ ତରତର ଲାଗୁଛି"',
    versionHistoryHeading: 'ପୁରୁଣା ଭର୍ସନ୍ ସବୁ',
    versionLabel: 'ଭର୍ସନ୍',
    statusPending: 'ତୋ ପାଇଁ ଅଟକିଛି',
    statusLocked: 'ଲକ୍ ହେଇଗଲା',
    statusChangesRequested: 'ତୁ ଚେଞ୍ଜ ମାଗିଛୁ',
    viewButton: 'ଦେଖ',
    hideButton: 'ଲୁଚେଇଦେ',
    feedbackGivenLabel: 'ତୋ ନୋଟ୍:',
    episodeStructuresHeading: 'ଏପିସୋଡ୍ ହିସାବରେ ତିନି-ଆକ୍ଟ ଢାଞ୍ଚା',
    generateSceneList: 'ସିନ୍ ଲିଷ୍ଟ ବନେଇଦେ',
    generatingSceneList: 'ଟିକେ ରହ, ସିନ୍ ଲିଷ୍ଟ ବନଉଛି…',
    sceneListHeading: 'ସିନ୍ ସିନ୍ କରି ଗୋଟେ ଲାଇନରେ',
    screenplayStageHeading: 'ସ୍କ୍ରିନପ୍ଲେ',
    sceneLabel: 'ସିନ୍',
    intExtLabel: 'INT/EXT',
    locationLabel: 'ଲୋକେସନ୍',
    descriptionLabel: 'କ\'ଣ ହଉଛି',
    movingScenesToDayLabel: 'ଏଇ ସିନ୍ ସବୁ ଯାଉଛି ଦିନ',
    affectedScenesHeading: 'ଏଥିରେ ଏଇ ସିନ୍ ସବୁ ବଦଳିବ:',
    dayLabel: 'ଦିନ',
    nightLabel: 'ରାତି',
    approveSceneListButton: 'ସିନ୍ ଲିଷ୍ଟ ଅପ୍ରୁଭ୍ କର',
    sceneListApprovedBadge: '✅ ସିନ୍ ଲିଷ୍ଟ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    sceneListFeedbackPlaceholder: 'କ\'ଣ ବଦଳେଇବା? ଯେମିତି: "ସିନ୍ 4 ରେ ଆଉ ଟିକେ ଟେନସନ୍ ଦରକାର" କି "ସିନ୍ 2 ଆଉ 3 କୁ ମିଶେଇଦେ"',
    approxMinutesUnit: (minutes) => `~${aiMovieDurationText(minutes, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')}`,
    totalRuntimeLabel: (total, target) => `ମୋଟାମୋଟି ${aiMovieDurationText(total, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')} ହେବ (ଟାର୍ଗେଟ୍: ${aiMovieDurationText(target, 'ସେକେଣ୍ଡ', 'ମିନିଟ୍')})`,
    runtimeMismatchNote: 'ଏଇଟା ଟାର୍ଗେଟ୍ ଲମ୍ବଠୁ ଅଲଗା ହେଇଯାଉଛି — ଅଧିକ କି କମ୍ ସିନ୍ ପାଇଁ ତଳେ "AI କୁ ବଦଳେଇବାକୁ କହ" ଦବା।',
    writeSceneButton: 'ଏ ସିନ୍ ଲେଖିଦେ',
    generatingScreenplayScene: 'ଟିକେ ରହ ଭାଇ, ସିନ୍ ଲେଖୁଛି…',
    screenplayCharactersLabel: 'ଚରିତ୍ର',
    dialogueLanguageEnglish: 'ଡାଇଲଗ୍: ଇଂରାଜୀ',
    dialogueLanguageOdia: 'ଡାଇଲଗ୍: ଓଡ଼ିଆ',
    dialogueLanguageHindi: 'ଡାଇଲଗ୍: ହିନ୍ଦୀ',
    floatingAgentTitle: 'ଅଟୋ ସ୍କ୍ରିନପ୍ଲେ ଏଜେଣ୍ଟ',
    aduHello: 'ହେ ଭାଇ! ଅଡୁ ଆସିଗଲା 👋 ଅଟୋ ସ୍କ୍ରିନପ୍ଲେ ପାଇଁ ମୋତେ ଟିପ।',
    aduBye: 'ବାଏ ଭାଇ! ପୁଣି ଡାକିବାକୁ "activate adu" ଲେଖ।',
    floatingAgentConceptPlaceholder: 'ଭାଇ, ତୋ ଗପଟା କ\'ଣ? ଯେମିତି: "ପୁଅ ବିଦେଶରେ କାମ କରିବାକୁ ଗଲା ପରେ ବୋହୂ ଆଉ ଶାଶୁଙ୍କୁ ମିଶି ଘର ଚଳେଇବାକୁ ପଡ଼ୁଛି।"',
    floatingAgentStartButton: 'ଚାଲ ଆରମ୍ଭ କରିବା',
    floatingAgentStarting: 'ଆରମ୍ଭ ହଉଛି…',
    floatingAgentStageLabel: 'ଷ୍ଟେଜ୍',
    floatingAgentStageNames: {
      starting: 'ଆରମ୍ଭ ହଉଛି',
      storylines: 'ଗପର ଲାଇନ୍ ସବୁ ଭାବୁଛି',
      'pitch-deck': 'ପିଚ୍ ଡେକ୍ ଲେଖୁଛି',
      'character-sheet': 'ଚରିତ୍ର ସବୁ ଗଢ଼ୁଛି',
      'three-act': 'ଗପର ଢାଞ୍ଚା ବସଉଛି',
      'bit-sheet': 'ବିଟ୍ ସିଟ୍ ବନଉଛି',
      'scene-list': 'ସିନ୍ ଲିଷ୍ଟ ଲେଖୁଛି',
      screenplay: 'ସ୍କ୍ରିନପ୍ଲେ ଲେଖୁଛି',
      'sequence-review': 'ସ୍କ୍ରିପ୍ଟ ଏଡିଟର ସିକ୍ୱେନ୍ସ ପରେ ସିକ୍ୱେନ୍ସ ସ୍କ୍ରିନପ୍ଲେ ଦେଖୁଛି',
      'quality-pass': 'ଶେଷ ଚେକ୍ — ଗୋଟେ କଥା ବାରମ୍ବାର ଆସିଛି କି ଦେଖୁଛି',
      'language-check': 'ଶେଷ ଭାଷା ଚେକ୍ — ବ୍ୟାକରଣ ଆଉ ସହଜ ଡାଇଲଗ୍',
      'story-brain': 'ସ୍ଟୋରି ବ୍ରେନ୍ ଗପ ଡିଜାଇନ୍ କରୁଛି',
      'story-bible': 'ସ୍ଟୋରି ବାଇବଲ୍ — ଏବେ ତୁ ଅପ୍ରୁଭ୍ କର',
      'story-bible-approved': 'ସ୍ଟୋରି ବାଇବଲ୍ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
      done: 'ସବୁ ସରିଗଲା!',
    },
    floatingAgentStatusAwaiting: 'ତୋ ପାଇଁ ଅଟକିଛି',
    floatingAgentStatusApproved: 'ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    bibleReadyLabel: 'ସ୍ଟୋରି ବାଇବଲ୍ ରେଡି। ଥରେ ପଢ଼ିନେ, ତା\'ପରେ ଅପ୍ରୁଭ୍ କର କି ନୋଟ୍ ଦେ।',
    bibleCriticsPassed: 'କ୍ରିଟିକ୍ ମାନେ ପାସ୍ କରିଦେଲେ',
    bibleCriticsNeedInput: 'ସବୁ କ୍ରିଟିକ୍ ଏବେ ବି 8 ଦେଇନାହାନ୍ତି — ବାକି ପ୍ରବଲେମ୍ ସବୁ ଦେଖ',
    bibleCriticDoctor: 'ସ୍ଟୋରି ଡାକ୍ତର',
    bibleCriticAudience: 'ଦର୍ଶକ',
    bibleCriticCulture: 'ସଂସ୍କୃତି',
    bibleQuestionLabel: 'ଯେଉଁ ପ୍ରଶ୍ନ ଲୋକଙ୍କୁ ଶେଷ ଯାଏଁ ବସେଇ ରଖିବ',
    bibleOpeningLabel: 'ଆରମ୍ଭ ଆଉ ତା\'ର ଶେଷ ହୁକ୍',
    bibleClimaxLabel: 'କ୍ଲାଇମାକ୍ସ',
    bibleFinalImageLabel: 'ଶେଷ ସଟ୍',
    bibleEpisodeHooksLabel: 'ପ୍ରତି ଏପିସୋଡ୍ କେମିତି ଶେଷ ହଉଛି',
    bibleSequenceHooksLabel: 'ପ୍ରତି ସିକ୍ୱେନ୍ସ କେମିତି ଶେଷ ହଉଛି',
    bibleOpenProblemsLabel: (count) => `କ୍ରିଟିକ୍ ମାନେ ଏବେ ବି ଧରୁଥିବା ପ୍ରବଲେମ୍ (${count})`,
    bibleOpenFullButton: 'ପୂରା ସ୍ଟୋରି ବାଇବଲ୍ ଖୋଲ',
    bibleApproveButton: 'ଅପ୍ରୁଭ୍ କର',
    bibleNotePlaceholder: 'ତୋ ନୋଟ୍ — କ\'ଣ ବଦଳେଇବା? ଯେମିତି: "ଜେଜେମାଙ୍କୁ ବଞ୍ଚେଇ ରଖ" କି "କ୍ଲାଇମାକ୍ସରେ ଆଉ ବଡ଼ ଟ୍ୱିଷ୍ଟ ଦରକାର"',
    bibleSendNoteButton: 'ମୋ ନୋଟ୍ ହିସାବରେ ବଦଳା',
    bibleSending: 'ପଠଉଛି…',
    bibleApprovedLabel: 'ଅପ୍ରୁଭ୍ ହେଇଗଲା — ଏବେ ଏଇ ସ୍ଟୋରି ବାଇବଲ୍‌ରୁ ସ୍କ୍ରିପ୍ଟ ଲେଖୁଛି।',
    floatingAgentSecondsSuffix: 'ସେ',
    floatingAgentFilmMinutesLabel: 'ଫିଲ୍ମ କେତେ ଲମ୍ବା? (ମିନିଟ୍)',
    floatingAgentStatusWorking: 'କାମ ଚାଲିଛି',
    floatingAgentStatusStopped: 'ଅଟକିଗଲା',
    floatingAgentTimelineTitle: 'ଷ୍ଟେଜ୍ ସବୁ',
    floatingAgentNotesTitle: "ଏଜେଣ୍ଟ ମାନେ କ'ଣ କହିଲେ",
    floatingAgentOpenProjectButton: 'ମୁଭି ସ୍କ୍ରିନରେ ଖୋଲ',
    floatingAgentDoneLabel: 'ଭାଇ, ତୋ ସ୍କ୍ରିନପ୍ଲେ ରେଡି!',
    floatingAgentDownloadButton: 'ସ୍କ୍ରିନପ୍ଲେ ଡାଉନଲୋଡ୍ କର',
    floatingAgentTranslateDownloadButton: 'ଅନୁବାଦ କରି ଡାଉନଲୋଡ୍ କର',
    floatingAgentFormatPdf: 'PDF',
    floatingAgentFormatWord: 'Word (.docx)',
    floatingAgentNewRunButton: 'ନୂଆ କରି ଆରମ୍ଭ କର',
    floatingAgentResumeButton: 'ଯେଉଁଠି ଅଟକିଥିଲା ସେଠୁ ଚଲା',
    floatingAgentResuming: 'ପୁଣି ଚାଲୁ ହଉଛି…',
    screenplayFeedbackPlaceholder: `କ'ଣ ବଦଳେଇବା ଭାଇ? ଯେମିତି: "ଡାଇଲଗ୍ ଟିକେ ଜୋରଦାର କର" ବା "ସେ ଯିବା ଆଗରୁ ଟିକେ ଚୁପ୍ ମୁହୂର୍ତ୍ତ ଦିଅ"`,
    screenplayCompleteBanner: '🎬 ପୂରା ସ୍କ୍ରିନପ୍ଲେ ଡ୍ରାଫ୍ଟ ସରିଗଲା! ଲକ୍ ହେଇଥିବା ଢାଞ୍ଚା ଆଉ ଫାଇନାଲ୍ ସ୍କ୍ରିନପ୍ଲେ ଏବେ ପରର ଷ୍ଟେଜ୍ କୁ ଯିବାକୁ ରେଡି।',
    screenplayProgressLabel: (drafted, total) => `${total} ରୁ ${drafted} ସିନ୍ ଲେଖା ସରିଲାଣି`,
    productionHeading: 'ପ୍ରଡକ୍ସନ୍ ମ୍ୟାନେଜମେଣ୍ଟ',
    scriptBreakdownHeading: 'ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍',
    autoBackfillInProgressNote: 'ପଛରେ କାଷ୍ଟ ଟିଅର୍ ଆଉ ଏପିସୋଡ୍ ନମ୍ବର ଅପଡେଟ୍ ହଉଛି — କିଛି ମିନିଟ୍ ଲାଗିପାରେ। ସରିଲେ ପେଜ୍ ଆପେ ରିଫ୍ରେସ୍ ହେବ, ତୋତେ କିଛି କ୍ଲିକ୍ କରିବାକୁ ପଡ଼ିବନି।',
    autoBackfillRetryingNote: 'ପଛରେ ଶେଷ ଅପଡେଟ୍ ଟା ହେଲାନି — ଏବେ ଆପେ ଆଉ ଥରେ ଚେଷ୍ଟା କରୁଛି। ହେଇଗଲେ ପେଜ୍ ରିଫ୍ରେସ୍ ହେବ।',
    generateBreakdownButton: 'ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍ କର',
    cancelBreakdownButton: 'ବାତିଲ୍ କରି ପୁଣି ଚେଷ୍ଟା କର',
    generatingBreakdownLabel: 'ଟିକେ ରହ, ସ୍କ୍ରିପ୍ଟ ଦେଖୁଛି…',
    generateAdSheetButton: 'AD ସିନ୍ ବ୍ରେକଡାଉନ୍ ସିଟ୍ ବନେଇଦେ',
    generatingAdSheetLabel: 'AD ସିଟ୍ ବନଉଛି…',
    downloadAdSheetLabel: 'AD ସିନ୍ ବ୍ରେକଡାଉନ୍ ସିଟ୍ ଡାଉନଲୋଡ୍ କର',
    artistListHeading: 'ଆର୍ଟିଷ୍ଟ ଲିଷ୍ଟ (କାଷ୍ଟ)',
    locationListHeading: 'ଲୋକେସନ୍ ଲିଷ୍ଟ',
    propsHeading: 'ପ୍ରପ୍ସ ଲିଷ୍ଟ',
    costumesHeading: 'ପୋଷାକ ଚେଞ୍ଜ',
    artHeading: 'ଆର୍ଟ ଡିପାର୍ଟମେଣ୍ଟ ନୋଟ୍',
    propsAndArtHeading: 'ପ୍ରପ୍ସ ଆଉ ଆର୍ଟ ଡିପାର୍ଟମେଣ୍ଟ ନୋଟ୍',
    costumeRecommendationsHeading: 'କେତେ ପୋଷାକ ଦରକାର',
    generateCostumeRecommendationsButton: 'ପୋଷାକ କେତେ ଲାଗିବ ହିସାବ କର',
    generatingCostumeRecommendationsLabel: 'ସିନ୍ ସବୁ ଦେଖୁଛି…',
    costumeApprovedBadge: '✅ ଅପ୍ରୁଭ୍ ହେଇଗଲା — ଲକ୍ ହେଇଗଲା',
    regenerateCostumeRecommendationButton: 'ପୁଣି ବନା',
    editCostumeSetsButton: 'ପୋଷାକ ଯୋଡ଼ / ହଟା',
    removeCostumeSetButton: 'ହଟା',
    addCostumeSetButton: 'ଆଉ ଗୋଟେ ଯୋଡ଼',
    approveCostumeButton: 'ଅପ୍ରୁଭ୍ କର',
    costumeSetCategoryPlaceholder: 'ପୋଷାକ କିସମ (ଯେମିତି: ଅଫିସ୍ ପୋଷାକ)',
    costumeSetQuantityPlaceholder: 'କେତେ',
    costumeSetReasonPlaceholder: 'କାହିଁକି? (ଇଚ୍ଛା ହେଲେ)',
    costumeRecommendationsNeedsAdSheetHint: 'ଆଗେ AD ସିନ୍ ବ୍ରେକଡାଉନ୍ ସିଟ୍ ବନା — କେଉଁ ଚରିତ୍ର କେଉଁ ସିନ୍‌ରେ ଅଛି ଜାଣିବାକୁ ଏଇଟା ଦରକାର।',
    downloadLabel: 'ଡାଉନଲୋଡ୍ କର',
    downloadFormatPdf: 'PDF',
    downloadFormatExcel: 'Excel',
    downloadFormatPpt: 'PowerPoint',
    pitchDeckDownloadHint: 'ପ୍ରେଜେଣ୍ଟେସନ୍ ଡାଉନଲୋଡ୍ ଖୋଲିବାକୁ ଆଗେ ଚରିତ୍ର ବନା — ସେମାନଙ୍କ ଡିଟେଲ୍ସ ଏଥିରେ ଯିବ।',
    scenesLabel: 'ସିନ୍',
    approveBreakdownButton: 'ଅପ୍ରୁଭ୍ କର',
    breakdownApprovedBadge: '✅ ସ୍କ୍ରିପ୍ଟ ବ୍ରେକଡାଉନ୍ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    breakdownFeedbackPlaceholder: 'କଣ ବଦଳେଇବି କହ? ଯେମିତି: "ମନ୍ଦିର ଅଗଣାକୁ ଅଲଗା ଲୋକେସନ୍ କର" କିମ୍ବା "ବାହାଘର ଶାଢ଼ୀକୁ ପୋଷାକରେ ବି ରଖ"',
    reviseBreakdownPlaceholder: 'ବ୍ରେକଡାଉନ୍‌ରେ କଣ ବଦଳେଇବି କହ?',
    reanalyzeButton: 'ଆଉ ଥରେ ଦେଖ',
    reanalyzingLabel: 'ଟିକେ ରହ, ଆଉ ଥରେ ଦେଖୁଛି…',
    editButton: 'ଏଡିଟ୍ କର',
    expandAllButton: 'ସବୁ ଖୋଲ',
    collapseAllButton: 'ସବୁ ବନ୍ଦ କର',
    addItemButton: '+ ଆଇଟମ୍ ଯୋଡ଼',
    removeItemButton: 'ହଟା',
    saveChangesButton: 'ମୋ ଚେଞ୍ଜ ସେଭ୍ କର',
    savingChangesLabel: 'ସେଭ୍ ହେଉଛି…',
    cancelEditButton: 'ବାତିଲ୍',
    sceneCountLabel: 'କେତେ ସିନ୍',
    tentativeScheduleDateLabel: 'ସୁଟିଂ ମୋଟାମୋଟି କେବେ ଆରମ୍ଭ?',
    scheduleTargetDaysLabel: 'ସୁଟିଂ କେତେ ଦିନ ଚାଲିବ?',
    scheduleSetupIntro: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ବନେଇବା ଆଗରୁ, ମୋଟାମୋଟି କେବେ ଆରମ୍ଭ ଆଉ କେତେ ଦିନର ସିଡ୍ୟୁଲ୍ ଚାହୁଁଛୁ ମୋତେ କହ।',
    scheduleSpecialInstructionsLabel: 'ସିଡ୍ୟୁଲ୍ କିଛି ଖାସ୍ ଢଙ୍ଗରେ ଚାହୁଁଛୁ କି? (ଇଚ୍ଛା ହେଲେ)',
    scheduleSpecialInstructionsPlaceholder: 'ଯେମିତି: "ଲୋକେସନ୍ ହିସାବରେ ଗୋଟିକ ପରେ ଗୋଟେ ସୁଟ୍ କର। ୫ ଦିନ, ରୋଜ ସକାଳ ୬ ଟାରୁ ୧୧ ଟା, କିନ୍ତୁ ଶେଷ ଦିନ ରେଷ୍ଟୁରାଣ୍ଟ/ପବ୍‌ରେ ପୂରା ରାତି ସୁଟିଂ।"',
    waitingOnProductionManagerNotice: 'ପ୍ରଡକ୍ସନ୍ ମ୍ୟାନେଜର୍ ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ବନେଇବା ଯାଏ ଟିକେ ରହ।',
    waitingOnProductionManagerImportNotice: 'ସ୍କ୍ରିପ୍ଟ ଇମ୍ପୋର୍ଟ ହେଇ ବ୍ରେକଡାଉନ୍ ହେବା ଯାଏ ଟିକେ ରହ।',
    productionUploadTitle: 'ସ୍କ୍ରିନପ୍ଲେ ଅପଲୋଡ୍ କର',
    productionUploadIntro: 'ଫାଇଲରୁ ସ୍କ୍ରିନପ୍ଲେ ଆଣ — PDF, Word, Excel, Final Draft, Scrite କିମ୍ବା ଟେକ୍ସଟ୍। ପରେ ଆଉଥରେ ଅପଲୋଡ୍ କଲେ ନୂଆଟି ପୁରୁଣାକୁ ବଦଳାଇଦେବ (ତୁମେ ଦେଇଥିବା କାଷ୍ଟ ରହିବ)।',
    productionUploadButton: 'ସ୍କ୍ରିନପ୍ଲେ ଫାଇଲ୍ ବାଛ',
    productionUploadWorking: 'ସ୍କ୍ରିନପ୍ଲେ ପଢ଼ା ଚାଲିଛି…',
    productionUploadFormats: 'PDF, Word (.docx, .doc), Excel (.xlsx), Final Draft (.fdx), Scrite (.scrite), Fountain ଓ ଟେକ୍ସଟ୍ ଫାଇଲ୍ ଚଳେ।',
    availabilityFormIntro: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ବନେଇବା ଆଗରୁ, ତୋ ମେନ୍ ଚରିତ୍ର (ଆର୍ଟିଷ୍ଟ) ଆଉ ଲୋକେସନ୍ କେବେ ଖାଲି ଅଛନ୍ତି ମୋଟାମୋଟି କହ। ଯାହା ଜାଣିନୁ ସେଥିରେ "ଜଣାନାହିଁ" ଦେଇଦେ — ମୁଁ ଆନ୍ଦାଜ କରିନେବି।',
    characterAvailabilityHeading: 'ଆର୍ଟିଷ୍ଟ କେବେ ଖାଲି?',
    locationAvailabilityHeading: 'ଲୋକେସନ୍ କେବେ ମିଳିବ?',
    availableDatesPlaceholder: 'ଯେମିତି: ମାର୍ଚ୍ଚ ସାରା ଖାଲି, ଶନି-ରବି ଛାଡ଼ି',
    unknownEstimateLabel: 'ଜଣାନାହିଁ — ତୁ ଆନ୍ଦାଜ କର',
    generateScheduleButton: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ବନେଇଦେ',
    generatingScheduleLabel: 'ଟିକେ ରହ ଭାଇ, ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ବନଉଛି…',
    shootScheduleHeading: 'ସୁଟିଂ ସିଡ୍ୟୁଲ୍',
    shootDayLabel: 'ଦିନ',
    conflictsHeading: 'ଏଇ ଝାମେଲା ଦେଖ',
    castCalledLabel: 'କାଷ୍ଟ ଡାକ',
    shootDayCompletedLabel: 'ହେଇଗଲା',
    dayMasterBreakdownLabel: 'ଦିନର ବ୍ରେକଡାଉନ୍ — ମାଷ୍ଟର',
    dayArtistBreakdownLabel: 'ଆର୍ଟିଷ୍ଟ ବ୍ରେକଡାଉନ୍',
    dayLocationBreakdownLabel: 'ଲୋକେସନ୍ ବ୍ରେକଡାଉନ୍',
    dayCostumeBreakdownLabel: 'ପୋଷାକ ବ୍ରେକଡାଉନ୍',
    dayPropertiesBreakdownLabel: 'ପ୍ରପ୍ସ ବ୍ରେକଡାଉନ୍',
    dayCallSheetLabel: 'କଲ୍ ସିଟ୍',
    costumeLabel: 'ପୋଷାକ',
    propertiesLabel: 'ପ୍ରପ୍ସ',
    adRemarkLabel: 'AD ନୋଟ୍',
    editSceneButton: 'ଏଡିଟ୍ କର',
    saveButton: 'ସେଭ୍ କର',
    savingLabel: 'ସେଭ୍ ହେଉଛି…',
    uploadHandwrittenNoteButton: 'ହାତଲେଖା ନୋଟ୍ ଅପଲୋଡ୍ କର (ଫଟୋ)',
    interpretingHandwrittenNoteLabel: 'ଫଟୋ ପଢ଼ୁଛି…',
    handwrittenNoteHint: 'ହାତଲେଖା ନୋଟ୍ (ପ୍ରପ୍ସ, ପୋଷାକ ନୋଟ୍, ରିମାର୍କ) ର ଫଟୋ ଉଠା କିମ୍ବା ଅପଲୋଡ୍ କର — ମୁଁ ପଢ଼ି ତୋତେ ଆଗେ ଦେଖେଇବି, ତୁ ହଁ କହିବା ଯାଏ କିଛି ବଦଳିବନି।',
    couldNotPlaceLabel: 'କେଉଁଠି ରଖିବି ବୁଝିପାରିଲିନି — ତୁ ନିଜେ ଯୋଡ଼ିଦେ',
    confirmApplyButton: 'ଠିକ୍ ଅଛି, ଲଗେଇଦେ',
    applyingLabel: 'ଲଗଉଛି…',
    markDayShotButton: 'ଏ ଦିନ ସୁଟ୍ ହେଇଗଲା',
    confirmShotScenesButton: 'ସୁଟ୍ ହେଇଥିବା ସିନ୍ ପକ୍କା କର',
    completionNotePlaceholder: 'ଯେଉଁ ସିନ୍ ସତରେ ହେଇନି ତାର ଟିକ୍ ହଟେଇଦେ, ଆଉ ଦରକାର ହେଲେ ନୋଟ୍ ଲେଖ (ଯେମିତି: "ଦିପହର ପରେ ବର୍ଷା ହେଲା, ଗଉଡ଼ ସିନ୍ ପୁଣି ସୁଟ୍ କରିବାକୁ ପଡ଼ିବ")। ଟିକ୍ ନଥିବା ସିନ୍ ନିଜେ ପରର ସିଡ୍ୟୁଲ୍‌କୁ ଚାଲିଯିବ।',
    recordingShotDayLabel: 'ଦିନଟା ସେଭ୍ କରୁଛି…',
    dayCompletionReportIntro: 'ଆଜି ସତରେ କଣ ହେଲା ନିଜ ଭାଷାରେ କହ — ସ୍କ୍ରିପ୍ଟର ଆସଲ ସିନ୍ ନମ୍ବର ଦେଇ କହ, ଠିକ୍ ତୋ କାଗଜ ସିଟ୍ ପରି।',
    dayCompletionReportPlaceholder: 'ଯେମିତି: "ଏପିସୋଡ୍ ୧ ର ସିନ୍ ୧-୬ ଆଉ ଏପିସୋଡ୍ ୩ ର 1A-1B ହେଇଗଲା। କାମବାଲୀ ଇଣ୍ଟରଭ୍ୟୁ (2A) ଆଉ ଏପିସୋଡ୍ ୨ ର ୭-୯ ହେଇପାରିଲାନି — ଆଉ ଦିନକୁ ଘୁଞ୍ଚିଗଲା।"',
    interpretReportButton: 'ମୋ ରିପୋର୍ଟ ପଢ଼',
    parsingDayCompletionLabel: 'ତୋ ରିପୋର୍ଟ ପଢ଼ୁଛି…',
    interpretedAsHeading: 'ମୁଁ ଏମିତି ବୁଝିଲି — ପକ୍କା କରିବା ଆଗରୁ ଥରେ ଦେଖିନେ:',
    completedLabel: 'ହେଇଗଲା',
    movesToNextDayLabel: 'ହେଇନି, ପର ଦିନକୁ ଯାଉଛି',
    noneLabel: 'କିଛି ନାହିଁ',
    reviewCheckboxesNote: 'ଉପରେ ସିନ୍ ବକ୍ସ ସବୁ ଏହା ହିସାବରେ ଟିକ୍ କରିଦେଇଛି — କିଛି ଭୁଲ ଲାଗିଲେ ପକ୍କା କରିବା ଆଗରୁ ନିଜେ ଠିକ୍ କରିଦେ।',
    extraScenesReportIntro: 'ଆଜି ସିଡ୍ୟୁଲ୍ ଆଗରୁ କିଛି ଏକ୍ସଟ୍ରା ସିନ୍ ସୁଟ୍ କଲୁ କି?',
    extraScenesReportPlaceholder: 'ଯେମିତି: "ସେଇ ଲୋକେସନ୍‌ରେ ଥିଲାବେଳେ ଏପିସୋଡ୍ ୪ ର ସିନ୍ ୧୨ ଆଉ ୧୩ ବି ସୁଟ୍ କଲୁ।"',
    extraScenesFoundHeading: 'କିଛି ଏକ୍ସଟ୍ରା ସିନ୍ ମିଳିଲା — ପକ୍କା କରିବା ଆଗରୁ ଥରେ ଦେଖିନେ:',
    prepareNextDaysButton: 'ପର ଦିନ ସବୁର ସିଡ୍ୟୁଲ୍ ବନେଇଦେ',
    preparingNextDaysLabel: 'ଟିକେ ରହ, ବନଉଛି…',
    prepareNextDaysFeedback: 'ଶେଷ ରେକର୍ଡ ହେଇଥିବା ଦିନ ସରିଗଲାଣି, ତେଣୁ ବାକି ସିନ୍ ସବୁକୁ ବାକି ସୁଟିଂ ଦିନରେ ପୁଣି ବାଣ୍ଟିଦେ — ଯେଉଁ ଦିନ ସରିଗଲାଣି ସେଗୁଡ଼ାକୁ ଛୁଇଁବୁନି।',
    artistScheduleHeading: 'ଆର୍ଟିଷ୍ଟ ହିସାବରେ',
    artistStatusWrappedLabel: 'ରାପ୍ ହେଇଗଲା',
    artistStatusPendingLabel: 'ବାକି ଅଛି',
    artistStatusInProgressLabel: 'ଚାଲିଛି',
    totalDaysLabel: 'ମୋଟ ଦିନ',
    approveScheduleButton: 'ଅପ୍ରୁଭ୍ କର',
    scheduleApprovedBadge: '✅ ସୁଟିଂ ସିଡ୍ୟୁଲ୍ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    scheduleFeedbackPlaceholder: 'କଣ ବଦଳେଇବି କହ? ଯେମିତି: "ମନ୍ଦିର ସିନ୍ ସବୁ ଏକାଠି କର" କିମ୍ବା "କାମିନୀ କେବଳ ଶନି-ରବି ଫ୍ରି, ସେଇ ହିସାବରେ କର"',
    generateCharacterSheetButton: 'ଚରିତ୍ର ବନେଇଦେ',
    generatingCharacterSheetLabel: 'ଟିକେ ରହ ଭାଇ, ଚରିତ୍ର ବନଉଛି…',
    characterSheetHeading: 'ଚରିତ୍ର ସିଟ୍',
    castingPptButton: '🎬 କାଷ୍ଟିଂ PPT ଡାଉନଲୋଡ୍ (ପ୍ରତି ଚରିତ୍ରର ଫଟୋ ସ୍ଥାନ ସହ)',
    approveCharacterSheetButton: 'ଅପ୍ରୁଭ୍ କର',
    characterSheetApprovedBadge: '✅ ଚରିତ୍ର ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    characterSheetFeedbackPlaceholder: 'କଣ ବଦଳେଇବି କହ? ଯେମିତି: "ଭିଲେନ୍ ନିଜକୁ ଠିକ୍ ଭାବିବାର କାରଣ ଆହୁରି ଜୋରଦାର କର" କିମ୍ବା "ଝିଅର ମନ ଭିତରର ଲଢ଼େଇ ଆହୁରି ଗଭୀର କର"',
    archetypeLabel: 'ଆର୍କିଟାଇପ୍',
    wantLabel: 'କଣ ଚାହେଁ',
    needLabel: 'ସତରେ କଣ ଦରକାର',
    flawLabel: 'କମଜୋରି',
    virtuesLabel: 'ଭଲ ଗୁଣ',
    innerConflictLabel: 'ମନ ଭିତରର ଲଢ଼େଇ',
    outerConflictLabel: 'ବାହାରର ଲଢ଼େଇ',
    arcLabel: 'କେମିତି ବଦଳେ (ଆର୍କ)',
    introductionBeatLabel: 'ପ୍ରଥମ ଏଣ୍ଟ୍ରି',
    heroLoglineLabel: 'ତା ନିଜ ଗପ (ସେ ହିରୋ ହେଲେ)',
    archetypeLabels: {
      hero: 'ହିରୋ',
      mentor: 'ଗୁରୁ',
      threshold_guardian: 'ବାଟ ଜଗୁଆଳି',
      herald: 'ଖବର ଆଣୁଥିବା ଲୋକ',
      shapeshifter: 'ରଙ୍ଗ ବଦଳଉଥିବା ଲୋକ',
      shadow: 'ଛାଇ (ଭିଲେନ୍)',
      ally: 'ସାଙ୍ଗ',
      trickster: 'ଠକ',
      skeptic: 'ସନ୍ଦେହ କରୁଥିବା ଲୋକ',
      community: 'ଗାଁ ସମାଜ',
    },
    generateBitSheet: 'ବିଟ୍ ସିଟ୍ ବନେଇଦେ',
    generatingBitSheet: 'ଟିକେ ରହ, ବିଟ୍ ସିଟ୍ ବନଉଛି…',
    bitSheetHeading: 'ବିଟ୍ ସିଟ୍ (ଗପର ମୋଡ଼)',
    approveBitSheetButton: 'ଅପ୍ରୁଭ୍ କର',
    bitSheetApprovedBadge: '✅ ବିଟ୍ ସିଟ୍ ଅପ୍ରୁଭ୍ ହେଇଗଲା',
    bitSheetFeedbackPlaceholder: 'କଣ ବଦଳେଇବି କହ? ଯେମିତି: "ସେ ଚିଠି ପାଇବାର ଗୋଟେ ବିଟ୍ ଯୋଡ଼" କିମ୍ବା "ମିଡ୍‌ପଏଣ୍ଟରେ ଆହୁରି ଟେନସନ୍ ଦରକାର"',
    bitTypeLabels: {
      opening_image: 'ପ୍ରଥମ ଫ୍ରେମ୍',
      theme_stated: 'ଗପର ମୂଳ କଥା',
      catalyst: 'ଯେଉଁଠୁ ସବୁ ଆରମ୍ଭ',
      reveal: 'ରହସ୍ୟ ଖୋଲିଲା',
      plot_point_1: 'ଗପର ମୋଡ଼ ୧',
      midpoint: 'ମଝି ବାଟ',
      setback: 'ଧକ୍କା',
      all_is_lost: 'ସବୁ ଶେଷ ଲାଗୁଛି',
      plot_point_2: 'ଗପର ମୋଡ଼ ୨',
      crisis: 'ସଙ୍କଟ',
      climax: 'କ୍ଲାଇମାକ୍ସ',
      realization: 'ଆଖି ଖୋଲିଲା',
      turning_point: 'ମୋଡ଼',
      resolution_beat: 'ସବୁ ସଜାଡ଼ି ହେଲା',
      final_image: 'ଶେଷ ଫ୍ରେମ୍',
    },
    scenePurposeLabels: {
      plot_advancing: 'ଗପ',
      character_revealing: 'ଚରିତ୍ର',
    },
    sceneTurnLabel: 'ମୋଡ଼',
  },
}

// Gender values are stored in English ('Male' / 'Female' / 'Unspecified'); show them in the chosen language.
function genderText(gender, t) {
  if (gender === 'Male') return t.genderMaleLabel
  if (gender === 'Female') return t.genderFemaleLabel
  if (!gender || gender === 'Unspecified') return t.unspecifiedLabel
  return gender
}

function formatBadgeText(format, t) {
  if (format?.type === 'series') {
    return t.formatSeries(format.episodeCount, format.episodeMinutes)
  }
  if (format?.type === 'vertical') {
    return t.formatVertical(format.episodeCount, format.episodeMinutes)
  }
  return format?.runtimeMinutes ? `${t.formatFilm} · ${t.formatFilmMinutes(format.runtimeMinutes)}` : t.formatFilm
}

const ICONS = {
  lightbulb: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path
        d="M9 18h6M10 21h4M12 3a6 6 0 0 0-6 6c0 2.5 1.5 4 2.5 5.5.5.7 1 1.5 1 2.5h5c0-1 .5-1.8 1-2.5C16.5 13 18 11.5 18 9a6 6 0 0 0-6-6Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  clapperboard: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M3 9h18v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9Z" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M3 9l1.5-4.5L9 6 7.5 9.5M9 9l1.5-4.5L15 6l-1.5 3.5M15 9l1.5-4.5L21 6l-1.5 3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  penNib: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 19l7-7 3 3-7 7-3-3Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 2l7.5 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  mic: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  users: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.5 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 20c0-3 2.7-5.5 6-5.5s6 2.5 6 5.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 14.8c2.9.3 5 2.6 5 5.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  calendar: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M4 5h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 10h18M8 3v4M16 3v4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  camera: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="14" r="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  document: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M6 3h8l4 4v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 3v4h4M8 12h8M8 16h8M8 20h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  pencil: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  pin: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6Z" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 15v5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  trash: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  download: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 3v12m0 0-4-4m4 4 4-4M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  upload: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 15V3m0 0 4 4m-4-4-4 4M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
}

function ActBlocks({ content, t, language }) {
  return (
    <>
      <div className="act-block">
        <h4>{t.setupLabel}</h4>
        <p>{content.setup.summary[language]}</p>
        <ul>
          {content.setup.beats.map((beat, index) => (
            <li key={index}>{beat[language]}</li>
          ))}
        </ul>
      </div>
      <div className="act-block">
        <h4>{t.confrontationLabel}</h4>
        <p>{content.confrontation.summary[language]}</p>
        <ul>
          {content.confrontation.beats.map((beat, index) => (
            <li key={index}>{beat[language]}</li>
          ))}
        </ul>
      </div>
      <div className="act-block">
        <h4>{t.resolutionLabel}</h4>
        <p>{content.resolution.summary[language]}</p>
        <ul>
          {content.resolution.beats.map((beat, index) => (
            <li key={index}>{beat[language]}</li>
          ))}
        </ul>
      </div>
    </>
  )
}

function EpisodeStructures({ episodeStructures, episodes, t, language }) {
  if (!episodeStructures) return null

  return (
    <div className="episode-structures">
      <h4>{t.episodeStructuresHeading}</h4>
      {episodeStructures.map((episodeStructure, index) => (
        <div key={index} className="episode-structure-card">
          <strong>
            {t.episodeLabel} {index + 1}
            {episodes?.[index] ? `: ${episodes[index].title[language]}` : ''}
          </strong>
          <ActBlocks content={episodeStructure} t={t} language={language} />
        </div>
      ))}
    </div>
  )
}

function BitRows({ bits, t, language }) {
  let lastAct = null

  return bits.map((bit, index) => {
    const showActHeader = bit.actNumber !== lastAct
    lastAct = bit.actNumber
    const actLabel =
      bit.actNumber === 1 ? t.setupLabel : bit.actNumber === 2 ? t.confrontationLabel : t.resolutionLabel

    return (
      <div key={index} className="bit-row">
        {showActHeader && <h4 className="scene-act-header">{actLabel}</h4>}
        <p className="bit-heading">
          <span className={`bit-type-badge bit-type-${bit.beatType}`}>{t.bitTypeLabels[bit.beatType]}</span>{' '}
          {bit.title[language]}
        </p>
        <p>{bit.description[language]}</p>
      </div>
    )
  })
}

function BitSheetView({ bitSheet, episodes, t, language }) {
  if (!bitSheet) return null

  if (bitSheet.episodeBits) {
    return (
      <div className="scene-list">
        {bitSheet.episodeBits.map((episodeBit, index) => (
          <div key={index} className="episode-structure-card">
            <strong>
              {t.episodeLabel} {index + 1}
              {episodes?.[index] ? `: ${episodes[index].title[language]}` : ''}
            </strong>
            <BitRows bits={episodeBit.bits} t={t} language={language} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="scene-list">
      <BitRows bits={bitSheet.bits} t={t} language={language} />
    </div>
  )
}

// A route that saves a new version of a scene doesn't report the scene's
// undo/redo step counts, so they're carried forward here: one more step to
// undo, and no redo (a new change clears it). Undo/Redo themselves return
// the real counts.
function withSceneHistoryCounts(previous, next) {
  if (next?.undoSteps !== undefined) return next
  return { ...next, undoSteps: previous ? (previous.undoSteps ?? 0) + 1 : 0, redoSteps: 0 }
}

function screenplayKey(episodeIndex, sceneIndex) {
  return `${episodeIndex ?? 'film'}-${sceneIndex}`
}

function countScenesInList(sceneList) {
  if (!sceneList) return 0
  if (sceneList.episodeScenes) {
    return sceneList.episodeScenes.reduce((sum, episode) => sum + episode.scenes.length, 0)
  }
  return sceneList.scenes.length
}

// Unique location names (English side, used as the stable key) across every
// scene in the list, film or series — for the availability form.
function extractUniqueLocations(sceneList) {
  if (!sceneList) return []
  const allScenes = sceneList.episodeScenes
    ? sceneList.episodeScenes.flatMap((episode) => episode.scenes)
    : sceneList.scenes
  const seen = new Set()
  const result = []
  for (const scene of allScenes) {
    if (!seen.has(scene.location.en)) {
      seen.add(scene.location.en)
      result.push(scene.location)
    }
  }
  return result
}

// Resolves a {episodeIndex, sceneIndex} shoot-schedule reference back to the
// actual scene object from the scene list, for display.
function lookupScene(sceneList, ref) {
  if (!sceneList) return null
  if (sceneList.episodeScenes) {
    return sceneList.episodeScenes[ref.episodeIndex]?.scenes[ref.sceneIndex] ?? null
  }
  return sceneList.scenes[ref.sceneIndex] ?? null
}

// Groups one shoot day's scenes by episode, then by location within that
// episode — so "Episode 2: 3 scenes in the Living Room, 4 in the Bedroom"
// reads as a single glance instead of a flat list the AD has to scan scene
// by scene. Preserves the schedule's own shoot order at both levels (first
// appearance order), rather than alphabetizing — that order is deliberate
// (linear-by-location, continuity-bundled), not something to re-sort.
function groupSceneRefsForDisplay(sceneRefs, sceneList, language) {
  const episodeGroups = []
  const episodeIndexToGroup = new Map()

  sceneRefs.forEach((ref, index) => {
    const scene = lookupScene(sceneList, ref)
    if (!scene) return
    const episodeKey = typeof ref.episodeIndex === 'number' ? ref.episodeIndex : null

    let episodeGroup = episodeIndexToGroup.get(episodeKey)
    if (!episodeGroup) {
      episodeGroup = { episodeIndex: episodeKey, locationGroups: [], locationKeyToGroup: new Map() }
      episodeIndexToGroup.set(episodeKey, episodeGroup)
      episodeGroups.push(episodeGroup)
    }

    const locationLabel = scene.location?.[language] || scene.location?.en || ''
    let locationGroup = episodeGroup.locationKeyToGroup.get(locationLabel)
    if (!locationGroup) {
      locationGroup = { location: locationLabel, items: [] }
      episodeGroup.locationKeyToGroup.set(locationLabel, locationGroup)
      episodeGroup.locationGroups.push(locationGroup)
    }
    locationGroup.items.push({ ref, index, scene })
  })

  return episodeGroups
}

// Who's actually IN this one scene — pulled from the AD Scene Breakdown
// Sheet (if one's been generated), matched by the same positional order it
// was built in, rather than a whole shoot day's cast list. Falls back to
// null when no AD sheet exists yet, so the caller can fall back to the
// day's charactersNeeded instead.
function lookupSceneCast(sceneList, adSheet, ref) {
  if (!sceneList || !adSheet) return null
  let flatIndex = 0
  if (sceneList.episodeScenes) {
    for (let e = 0; e < sceneList.episodeScenes.length; e++) {
      const scenes = sceneList.episodeScenes[e].scenes
      for (let s = 0; s < scenes.length; s++) {
        if (e === ref.episodeIndex && s === ref.sceneIndex) return adSheet[flatIndex]?.mainCharacters ?? null
        flatIndex += 1
      }
    }
    return null
  }
  return adSheet[ref.sceneIndex]?.mainCharacters ?? null
}

// A raw scene number is sometimes just a code ("1A", "7") and sometimes
// the verbatim script text including the word itself ("SCENE 1") — strip
// that prefix so a label is never built as "Scene SCENE 1".
function cleanSceneNumber(raw) {
  return String(raw).replace(/^\s*(SCENE|SC)\.?\s*/i, '')
}

// Stored dates stay ISO (yyyy-mm-dd) — that's what <input type="date"> and
// the backend's own date arithmetic need — this only reformats one for
// DISPLAY, to the day-month-year order this production actually uses.
function formatDisplayDate(isoDate) {
  if (!isoDate) return isoDate
  const [y, m, d] = isoDate.split('-')
  if (!y || !m || !d) return isoDate
  return `${d}-${m}-${y}`
}

// A long series/film title needs to fit the sidebar's fixed width without
// being cut off or shrunk illegibly — splitting off a trailing "Season 2" /
// "Part 1" / "S2" style suffix onto its own smaller line (like the
// reference UI's title treatment) reads far better than one long truncated
// line. Titles without that pattern are left as a single line.
function splitProjectTitleForSidebar(title) {
  const match = /^(.*?)[\s:—-]+((?:season|part|series|s)\.?\s*\d+.*)$/i.exec(title || '')
  if (!match) return { main: title, sub: '' }
  return { main: match[1].trim(), sub: match[2].trim() }
}

// Every client-downloaded file gets the same "when was this generated"
// stamp the server's own exports use, so a saved project file is dated too.
// The interval button only appears once the film has run at least this
// long (the user's call: an interval belongs roughly 50 minutes in, never
// on Beat 1). Measured with the Beat Sheet's own fixed times, added up to
// the end of each beat.
const AI_MOVIE_EARLIEST_INTERVAL_MINUTES = 50

function aiMovieMinutesAtEndOfBeat(beats, beatIndex) {
  return beats.slice(0, beatIndex + 1).reduce((sum, beat) => sum + (Number(beat?.runtimeMinutes) || 0), 0)
}

// A Beat Sheet written before beats had times can't be measured, so there
// the button stays on every beat, as before.
function aiMovieIntervalAllowedAfterBeat(beats, beatIndex) {
  if (beatIndex >= beats.length - 1) return false
  if (!beats.some((beat) => Number(beat?.runtimeMinutes) > 0)) return true
  return aiMovieMinutesAtEndOfBeat(beats, beatIndex) >= AI_MOVIE_EARLIEST_INTERVAL_MINUTES
}

// AI Movie screen times are shown in seconds (the user's call: "12 sec",
// never "0.2 min"); anything a minute or longer reads as minutes and
// seconds ("1 min 6 sec"), so a 3-minute song or beat stays readable.
function aiMovieDurationText(minutes, secUnit, minUnit) {
  const totalSeconds = Math.round((Number(minutes) || 0) * 60)
  if (totalSeconds < 60) return `${totalSeconds} ${secUnit}`
  const wholeMinutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return seconds ? `${wholeMinutes} ${minUnit} ${seconds} ${secUnit}` : `${wholeMinutes} ${minUnit}`
}

function formatExportTimestamp(date = new Date()) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const day = date.getDate()
  const month = months[date.getMonth()]
  const year = date.getFullYear()
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const hours12 = date.getHours() % 12 || 12
  const ampm = date.getHours() >= 12 ? 'PM' : 'AM'
  return `${day}-${month}-${year}_${hours12}.${minutes}${ampm}`
}

// Display groups for the artist casting list. Speaking characters split
// into Lead/Sidekick/Extra by narrative importance (castTier); the two
// non-speaking castCategory values (present-but-silent, and off-screen
// voice-only) collapse into ONE "non_speaking" group, since neither needs
// individual casting. Unclassified (not yet run) floats to the top so
// it's obvious there's still something to classify.
const CAST_TIER_GROUP_ORDER = { unclassified: -1, lead: 0, sidekick: 1, extra: 2, non_speaking: 3 }

// A sentinel crew "characterName" — not a real character label — so ONE
// crew member can stand in for every Extra/Junior character at once,
// instead of casting each one individually.
const JUNIOR_ARTIST_COORDINATOR_KEY = '__junior_artist_coordinator__'

function castTierGroup(item) {
  if (!item.castCategory) return 'unclassified'
  if (item.castCategory !== 'speaking') return 'non_speaking'
  return item.castTier || 'extra'
}

function castTierGroupLabel(group, t) {
  if (group === 'lead') return t.castTierLeadLabel
  if (group === 'sidekick') return t.castTierSidekickLabel
  if (group === 'extra') return t.castTierExtraLabel
  if (group === 'non_speaking') return t.castTierNonSpeakingLabel
  return t.castCategoryUnclassifiedLabel
}

// null for a film/short with no episodes, or an item episode-tagging
// hasn't reached yet — nothing renders in either case.
function formatEpisodeNumbers(item, t) {
  if (!item.episodeNumbers || item.episodeNumbers.length === 0) return null
  return `${t.episodeNumbersPrefix} ${item.episodeNumbers.join(', ')}`
}

// wa.me needs the number in full international form with no "+", spaces, or
// leading zero. Every contact number seen in this app so far is a plain
// 10-digit Indian mobile number with no country code typed in, so that's the
// only case worth guessing at — anything already carrying a country code is
// left as-is rather than mangled.
function normalizePhoneForWhatsApp(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`
  if (digits.length >= 11) return digits
  return null
}

// A reasonable default tentative shoot start date — roughly 3 weeks out,
// enough prep time after a script breakdown before cameras roll. Just a
// starting suggestion; the Production Manager can change it before generating.
function defaultTentativeStartDate() {
  const d = new Date()
  d.setDate(d.getDate() + 21)
  return d.toISOString().slice(0, 10)
}

// Scenes written before dialogue language became a per-scene choice stored
// text/parenthetical as {en, or, hi} bilingual objects, not plain strings —
// rendering one of those objects directly as a JSX child crashes React
// ("Objects are not valid as a React child"), taking down the whole app.
// This normalizes either shape so older, already-written scenes keep
// displaying (in the app's current language toggle) alongside new ones.
function screenplayText(value, language) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') return value[language] ?? value.en ?? value.or ?? value.hi ?? ''
  return ''
}

function ScreenplayElements({ elements, language }) {
  return (
    <div className="screenplay-elements">
      {elements.map((element, index) => {
        const text = screenplayText(element.text, language)
        const parenthetical = screenplayText(element.parenthetical, language)
        if (element.type === 'dialogue') {
          const modifier = element.characterModifier && element.characterModifier !== 'none' ? ` (${element.characterModifier})` : ''
          return (
            <div key={index} className="screenplay-dialogue">
              <p className="screenplay-character">{element.character}{modifier}</p>
              {parenthetical && (
                <p className="screenplay-parenthetical">({parenthetical})</p>
              )}
              <p className="screenplay-dialogue-text">{text}</p>
            </div>
          )
        }
        if (element.type === 'transition') {
          return (
            <p key={index} className="screenplay-transition">
              {text}
            </p>
          )
        }
        if (element.type === 'flashback') {
          return (
            <p key={index} className="screenplay-flashback">
              <strong>FLASH - {element.character}'S POV:</strong> {text}
            </p>
          )
        }
        return (
          <p key={index} className="screenplay-action">
            {text}
          </p>
        )
      })}
    </div>
  )
}

// `editingNote` is set while this scene is open in the manual editor: asking
// the AI for changes then would be hidden behind (and later overwritten by)
// the editor's older copy, so it waits until the edit is saved or cancelled.
// A line-by-line comparison of two versions of a scene: [{ kind: 'same' | 'add' | 'del', line }] (longest common run of lines kept)
function lineDiff(before, after) {
  const n = before.length
  const m = after.length
  const keep = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) keep[i][j] = before[i] === after[j] ? keep[i + 1][j + 1] + 1 : Math.max(keep[i + 1][j], keep[i][j + 1])
  const out = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (before[i] === after[j]) { out.push({ kind: 'same', line: after[j] }); i++; j++ }
    else if (keep[i + 1][j] >= keep[i][j + 1]) { out.push({ kind: 'del', line: before[i] }); i++ }
    else { out.push({ kind: 'add', line: after[j] }); j++ }
  }
  while (i < n) out.push({ kind: 'del', line: before[i++] })
  while (j < m) out.push({ kind: 'add', line: after[j++] })
  return out
}

// Admin: the episode (or every episode) as a Word file in the narrated Hinglish "approval format". The AI retells each scene on the
// server, so this runs as a background job: start it, watch the progress, and the file downloads by itself when it is ready.
function ApprovalFormatButton({ sceneListId, episodeIndex, all, label, t }) {
  const [state, setState] = useState(null) // { done, total } while it works, { error } after a failure, { ready: { url, filename } } when the file waits for a tap
  const base = `${BACKEND_URL}/api/scene-lists/${sceneListId}/approval-format`
  useEffect(() => () => { if (state?.ready) URL.revokeObjectURL(state.ready.url) }, [state?.ready])
  // One try: start the job, wait for it, fetch the file. Resolves { blob, filename }, or null when the server lost the job (it was
  // restarted, e.g. by an update) — the scenes already retold are remembered, so simply starting again is quick.
  async function attempt() {
    const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(all ? { all: true } : { episodeIndex }) })
    const started = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(started.error || t.genericError)
    let filename = 'approval-format.docx'
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      let poll
      try { poll = await fetch(`${base}/${started.jobId}`) } catch { await new Promise((resolve) => setTimeout(resolve, 3000)); return null }
      const status = await poll.json().catch(() => ({}))
      if (poll.status === 404) return null
      if (!poll.ok) throw new Error(status.error || t.genericError)
      if (status.status === 'error') throw new Error(status.error || t.genericError)
      if (status.status === 'running') { setState({ done: status.done, total: status.total }); continue }
      filename = status.filename || filename
      break
    }
    // the file is fetched like every other request here (with the login), then saved — a plain link to the server would not carry the login on some phones
    const file = await fetch(`${base}/${started.jobId}/file`)
    if (file.status === 404) return null
    if (!file.ok) throw new Error((await file.json().catch(() => ({}))).error || t.genericError)
    return { blob: await file.blob(), filename }
  }
  async function start() {
    setState({ done: 0, total: 0 })
    try {
      let result = null
      for (let tries = 0; tries < 3 && !result; tries++) result = await attempt()
      if (!result) throw new Error(t.approvalLost)
      const url = URL.createObjectURL(result.blob)
      // try to save it at once; a phone often blocks a download that starts seconds after the tap, so a button the person taps stays below
      const link = document.createElement('a')
      link.href = url
      link.download = result.filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setState({ ready: { url, filename: result.filename } })
    } catch (error) {
      setState({ error: error.message || t.genericError })
    }
  }
  const running = state && !state.error && !state.ready
  return (
    <span className="approval-format-download">
      <button type="button" className="cancel-button" onClick={start} disabled={running} title={t.approvalNote}>
        {running ? t.approvalRunning(state.done, state.total) : label}
      </button>
      {state?.ready && (
        <a className="approval-ready-link" href={state.ready.url} download={state.ready.filename}>
          {t.approvalReady(state.ready.filename)}
        </a>
      )}
      {state?.error && <span className="feedback-note">{state.error}</span>}
    </span>
  )
}

// Admin: a short review of what changed in ONE episode (or the whole film), shown at the end of that episode.
// Built from the version history the app keeps for every scene; click a scene to see its last change line by line.
function EpisodeChangeReview({ sceneList, episodeIndex, t }) {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(null) // { scene, versions }
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let cancelled = false
    setData(null)
    setOpen(null)
    fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/change-history`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('no'))))
      .then((d) => { if (!cancelled) setData(d.episodes.find((e) => e.episodeIndex === episodeIndex) ?? null) })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [sceneList, episodeIndex])
  async function openScene(scene) {
    setOpen({ scene, versions: null })
    try {
      const query = `sceneIndex=${scene.sceneIndex}${episodeIndex === null ? '' : `&episodeIndex=${episodeIndex}`}`
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/change-history/scene?${query}`)
      const body = await response.json().catch(() => ({}))
      setOpen({ scene, versions: response.ok ? body.versions : [] })
    } catch { setOpen({ scene, versions: [] }) }
  }
  if (failed) return null
  const changed = data?.scenes.filter((sc) => sc.changes > 0) ?? []
  return (
    <div className="episode-change-review">
      <p><strong>{t.reviewTitle(episodeIndex)}</strong></p>
      {!data && <p className="breakdown-item-meta">…</p>}
      {data && data.totalChanges === 0 && <p className="breakdown-item-meta">{t.historyNever}</p>}
      {data && data.totalChanges > 0 && (
        <>
          <p className="breakdown-item-meta">
            {t.historyEpisodeLine(data)} · {t.workFirstLast(new Date(data.firstAt).toLocaleString(), new Date(data.lastAt).toLocaleString())}
          </p>
          {data.people?.length > 0 && <p className="breakdown-item-meta">{t.reviewPeople(data.people)}</p>}
          {changed.map((sc) => (
            <p key={sc.sceneIndex} className="breakdown-item-meta">
              <button type="button" className="cancel-button" onClick={() => (open?.scene.sceneIndex === sc.sceneIndex ? setOpen(null) : openScene(sc))}>{sc.sceneNumber}</button>
              {' '}{sc.location} — {t.historySceneLine(sc)} — {t.historySource[sc.lastSource] ?? sc.lastSource}{t.historyBy(sc.lastBy)}
            </p>
          ))}
          {open && !open.versions && <p className="breakdown-item-meta">…</p>}
          {open?.versions && open.versions.length > 0 && (() => {
            const v = open.versions
            const last = v[v.length - 1]
            const diff = lineDiff(v.length > 1 ? v[v.length - 2].lines : [], last.lines)
            return (
              <div className="script-history-version">
                <p className="breakdown-item-meta"><strong>{open.scene.sceneNumber} — {t.historyVersion(v.length, new Date(last.at).toLocaleString(), `${t.historySource[last.source] ?? last.source}${t.historyBy(last.by)}`)}</strong></p>
                {diff.map((d, j) => (
                  <p key={j} style={{ margin: '2px 0', background: d.kind === 'add' ? 'rgba(46,160,67,0.18)' : d.kind === 'del' ? 'rgba(248,81,73,0.18)' : 'transparent', textDecoration: d.kind === 'del' ? 'line-through' : 'none' }}>
                    {d.kind === 'add' ? '+ ' : d.kind === 'del' ? '− ' : '  '}{d.line}
                  </p>
                ))}
              </div>
            )
          })()}
        </>
      )}
    </div>
  )
}

function ScreenplayBlock({ episodeIndex, sceneIndex, t, language, screenplay, toolsOnly = false, editingNote = null }) {
  if (!screenplay) return null

  const key = screenplayKey(episodeIndex, sceneIndex)
  const draft = screenplay.scenesByKey[key]
  const isGenerating = screenplay.generatingKey === key
  const isSubmittingFeedback = screenplay.submittingFeedbackKey === key
  const showFeedbackForm = screenplay.feedbackFormKey === key

  if (!draft) {
    const dialogueLanguage = screenplay.dialogueLanguageByKey[key] ?? 'en'
    return (
      <div className="write-scene-controls">
        <select
          className="dialogue-language-select"
          value={dialogueLanguage}
          onChange={(e) => screenplay.onDialogueLanguageChange(key, e.target.value)}
          disabled={isGenerating}
        >
          <option value="en">{t.dialogueLanguageEnglish}</option>
          <option value="or">{t.dialogueLanguageOdia}</option>
          <option value="hi">{t.dialogueLanguageHindi}</option>
        </select>
        <button
          className="choose-button write-scene-button"
          onClick={() => screenplay.onWriteScene(episodeIndex, sceneIndex, dialogueLanguage)}
          disabled={isGenerating}
        >
          {isGenerating ? t.generatingScreenplayScene : t.writeSceneButton}
        </button>
        <AnalyzingProgressBar active={isGenerating} label={t.generatingScreenplayScene} estimatedSeconds={25} />
      </div>
    )
  }

  return (
    <div className={toolsOnly ? 'screenplay-block screenplay-block-tools' : 'screenplay-block'}>
      {!toolsOnly && draft.charactersPresent?.length > 0 && (
        <p className="screenplay-characters-line">{t.screenplayCharactersLabel}: {draft.charactersPresent.join(', ')}</p>
      )}
      {!toolsOnly && <ScreenplayElements elements={draft.elements} language={language} />}

      {draft.previousFeedback && (
        <p className="feedback-note">
          <strong>{t.changesRequestedBadge}</strong> "{draft.previousFeedback}"
        </p>
      )}

      <div className="screenplay-block-actions">
        <button className="cancel-button" onClick={() => screenplay.onToggleFeedback(key)} disabled={Boolean(editingNote)}>
          {t.requestChangesButton}
        </button>
      </div>
      {editingNote && <p className="script-tools-editing-note">{editingNote}</p>}

      {showFeedbackForm && (
        <div className="feedback-form">
          <MicTextarea
            className="feedback-textarea"
            value={screenplay.feedbackTextByKey[key] || ''}
            onChange={(e) => screenplay.onFeedbackTextChange(key, e.target.value)}
            placeholder={t.screenplayFeedbackPlaceholder}
          />
          <button
            className="choose-button"
            onClick={() => screenplay.onSubmitFeedback(key, draft.id)}
            disabled={Boolean(editingNote) || isSubmittingFeedback || !(screenplay.feedbackTextByKey[key] || '').trim()}
          >
            {isSubmittingFeedback ? t.submittingFeedback : t.submitFeedback}
          </button>
        </div>
      )}
    </div>
  )
}

const AUTO_PIPELINE_RUN_ID_STORAGE_KEY = 'filmmaking-app:floatingAgentRunId'
const FLOATING_AGENT_POSITION_STORAGE_KEY = 'filmmaking-app:floatingAgentPosition'

// Different cutout poses for different moments — waving/pointing while
// idle, thinking-with-a-clipboard while a run is actually working, and
// celebrating once it's done — cycled on a timer per set (not a CSS sprite
// grid, since the source frames aren't uniform width). Genuinely swapping
// both POSE and frame is what reads as "alive and reacting", not just a
// single static image gently bobbing.
const FLOATING_AGENT_FRAME_SETS = {
  idle: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `/agent/idle/${n}.png`),
  working: [1, 2, 3, 4].map((n) => `/agent/working/${n}.png`),
  done: [1, 2, 3, 4].map((n) => `/agent/done/${n}.png`),
  failed: [1, 2, 3, 4].map((n) => `/agent/working/${n}.png`),
}

// Adu (the auto screenplay agent buddy) stays hidden until the admin types
// "activate adu" in any writing box; "deactivate adu" sends him away. The
// choice is remembered in this browser.
// the two writer logins: the Story & Screenplay Writer (one project given by the admin) and the Independent Writer (makes his own projects)
const isWriterRole = (role) => role === 'screenplay_writer' || role === 'independent_writer'

const ADU_ACTIVE_STORAGE_KEY = 'filmybase.aduActive'
const ADU_EVENT = 'filmybase:adu'
const ADU_COMMAND = /\b(de)?activate\s+adu\b/i
// Little tricks he does at random while idle (each is a CSS animation).
const ADU_TRICKS = ['hop', 'flip', 'spin', 'wiggle', 'dance', 'stretch', 'peek', 'tilt', 'float', 'slide', 'heartbeat', 'look']

function readAduActive() {
  try {
    return localStorage.getItem(ADU_ACTIVE_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

// Watches every input / textarea on the page for the magic words. When
// found, it switches Adu on/off and takes the words back out of the box
// (through the browser's own value setter + an input event, so React's
// state gets the cleaned text too).
function useAduCommand() {
  useEffect(() => {
    function onInput(event) {
      const el = event.target
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
      const match = el.value.match(ADU_COMMAND)
      if (!match) return
      const active = !match[1]
      try { localStorage.setItem(ADU_ACTIVE_STORAGE_KEY, active ? '1' : '0') } catch { /* fine */ }
      window.dispatchEvent(new CustomEvent(ADU_EVENT, { detail: { active } }))
      setTimeout(() => {
        const cleaned = el.value.replace(ADU_COMMAND, '').replace(/[ \t]{2,}/g, ' ').trim()
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, cleaned)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, 0)
    }
    document.addEventListener('input', onInput, true)
    return () => document.removeEventListener('input', onInput, true)
  }, [])
}

function floatingAgentFramesFor(runStatus) {
  return FLOATING_AGENT_FRAME_SETS[runStatus] ?? FLOATING_AGENT_FRAME_SETS.idle
}

// Coarse but real progress: each stage the backend reports maps to a step
// in this fixed sequence, so the panel can show an actual filling progress
// bar (not just a spinner) even though we don't have finer-grained percent
// data from the server.
const AUTO_PIPELINE_STAGE_ORDER = [
  'starting', 'story-brain', 'story-bible', 'storylines', 'pitch-deck', 'character-sheet', 'three-act', 'bit-sheet', 'scene-list',
  'screenplay', 'sequence-review', 'quality-pass', 'language-check', 'done',
]
// The stages the pen window's timeline lists (everything but start/done).
const AUTO_PIPELINE_TIMELINE_STAGES = AUTO_PIPELINE_STAGE_ORDER.slice(1, -1)
// The Story Brain designs films and web series first (STORY_BRAIN_DESIGN.md);
// vertical micro-dramas skip it.
const STORY_BRAIN_STAGES = ['story-brain', 'story-bible']
function runUsesStoryBrain(format) {
  return format?.type === 'film' || format?.type === 'series'
}

// The one-page summary of a Story Bible the user approves (or gives a note on).
// SYNOPSIS MODE review: the user's own synopsis, episode by episode. Black = their words, exactly. Red = a change (accepted, or proposed and waiting).
function SynopsisReview({ bible, busy, onDecide }) {
  const suggestions = bible.synopsisReview?.suggestions ?? []
  const scores = bible.synopsisReview?.episodeScores ?? []
  const pending = suggestions.filter((x) => x.status === 'pending').length
  const kind = bible.units?.kind === 'sequence' ? 'Sequence' : 'Episode'
  return (
    <div className="synopsis-review">
      <p className="synopsis-legend"><span className="syn-same-sample">Black</span> = your synopsis, exactly as you wrote it · <span className="syn-changed-sample">Red</span> = a change (accepted, or suggested and waiting for your answer)</p>
      {bible.review?.scores && (
        <p className="dd-fine">Critics: {Object.entries(bible.review.scores).map(([k, v]) => `${({ storyDoctor: 'Story doctor', audienceCritic: 'Audience critic', cultureExpert: 'Odisha culture expert' })[k] ?? k} ${v}/10`).join(' · ')}</p>
      )}
      <div className="synopsis-actions">
        <button type="button" className="choose-button" disabled={busy || pending === 0} onClick={() => onDecide({ all: 'accept' })}>Accept all changes</button>
        <button type="button" className="cancel-button" disabled={busy || pending === 0} onClick={() => onDecide({ all: 'reject' })}>Reject all</button>
        <span className="dd-fine">{suggestions.length === 0 ? 'Adu has no changes to suggest.' : `${pending} waiting for your answer`}</span>
      </div>
      {(bible.blueprint ?? []).map((u) => {
        const mine = suggestions.filter((x) => x.unit === u.number)
        const score = scores.find((x) => x.unit === u.number)
        return (
          <section key={u.number} className="synopsis-episode">
            <h4>{kind} {u.number}: {u.title}{score ? <span className="synopsis-score"> {score.score}/10</span> : null}</h4>
            {score?.note && <p className="dd-fine">{score.note}</p>}
            <div className="synopsis-paper">
              {(u.parts ?? [{ kind: 'same', text: u.synopsis }]).map((part, i) => (
                part.kind === 'same'
                  ? <span key={i} className="syn-same">{part.text}</span>
                  : <span key={i} className={part.kind === 'changed' ? 'syn-changed' : 'syn-proposed'}>{part.was && part.kind === 'proposed' ? <del className="syn-was">{part.was}</del> : null}{part.was && part.kind === 'proposed' ? ' ' : ''}{part.text}</span>
              ))}
            </div>
            {mine.map((x) => (
              <div key={x.id} className={`synopsis-suggestion is-${x.status}`}>
                <p><strong>{x.severity === 'major' ? 'Important: ' : ''}{x.why}</strong></p>
                <p className="dd-fine">Your words: “{x.original}”</p>
                <p className="syn-changed">Change to: “{x.replacement}”</p>
                {x.status === 'pending' ? (
                  <div className="synopsis-actions">
                    <button type="button" className="choose-button" disabled={busy} onClick={() => onDecide({ decisions: { [x.id]: 'accept' } })}>Accept</button>
                    <button type="button" className="cancel-button" disabled={busy} onClick={() => onDecide({ decisions: { [x.id]: 'reject' } })}>Reject</button>
                  </div>
                ) : (
                  <p className="dd-fine">{x.status === 'accepted' ? 'Accepted — it will be in the story.' : 'Rejected — your words stay.'} <button type="button" className="cancel-button" disabled={busy} onClick={() => onDecide({ decisions: { [x.id]: x.status === 'accepted' ? 'reject' : 'accept' } })}>Change my answer</button></p>
                )}
              </div>
            ))}
          </section>
        )
      })}
      <p className="dd-fine">Anything you do not accept is left out. Press Approve when you are happy: Adu then writes the one-liners, scenes and the screenplay from this synopsis.</p>
    </div>
  )
}

function StoryBibleSummary({ bible, t }) {
  const p = bible.promise ?? {}
  const units = bible.blueprint ?? []
  const first = units[0]
  const review = bible.review
  const criticNames = { storyDoctor: t.bibleCriticDoctor, audienceCritic: t.bibleCriticAudience, cultureExpert: t.bibleCriticCulture }
  const openProblems = Object.entries(review?.reports ?? {}).flatMap(([key, report]) =>
    (report.problems ?? []).filter((x) => x.severity !== 'minor').map((x) => ({ critic: criticNames[key] ?? key, ...x }))
  )
  return (
    <div className="story-bible-summary">
      <h3 className="story-bible-title">{p.title}</h3>
      <p className="story-bible-logline">{p.logline}</p>
      {review && (
        <div className={`story-bible-verdict ${review.passed ? 'is-passed' : 'is-open'}`}>
          <strong>{review.passed ? t.bibleCriticsPassed : t.bibleCriticsNeedInput}</strong>
          <div className="story-bible-scores">
            {Object.entries(review.scores ?? {}).map(([key, score]) => (
              <span key={key} className={`floating-agent-score ${autoPipelineScoreClass(score)}`}>{criticNames[key] ?? key} {score}/10</span>
            ))}
          </div>
        </div>
      )}
      <dl className="story-bible-points">
        <dt>{t.bibleQuestionLabel}</dt><dd>{p.centralQuestion}</dd>
        {first && (<><dt>{t.bibleOpeningLabel}</dt><dd>{first.coldOpen}<br /><em>{first.endingHook}</em></dd></>)}
        {bible.climax && (<><dt>{t.bibleClimaxLabel}</dt><dd>{bible.climax.reversal} {bible.climax.heroChoice}</dd><dt>{t.bibleFinalImageLabel}</dt><dd>{bible.climax.finalImage}</dd></>)}
      </dl>
      <p className="floating-agent-section-title">{bible.units?.kind === 'episode' ? t.bibleEpisodeHooksLabel : t.bibleSequenceHooksLabel}</p>
      <ol className="story-bible-hooks">
        {units.map((u) => (
          <li key={u.number}>
            <strong>{u.title}</strong>
            {u.synopsis ? <p className="story-bible-synopsis">{u.synopsis}</p> : <> — {u.endingHook}</>}
            {u.synopsis && (u.cliffhangerImage || u.endingHook) && <p><em>Ends on: {u.cliffhangerImage || u.endingHook}</em>{u.burningQuestion ? <><br /><em>Burning question: {u.burningQuestion}</em></> : null}</p>}
          </li>
        ))}
      </ol>
      {openProblems.length > 0 && (
        <details className="story-bible-problems">
          <summary>{t.bibleOpenProblemsLabel(openProblems.length)}</summary>
          <ul>
            {openProblems.map((x, i) => (
              <li key={i}><strong>{x.critic} — {x.where}:</strong> {x.problem}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

// One run-log note, split into the parts the pen window shows: the judge's
// score (as a coloured chip), the version number, a small icon for the
// special notes, and the rest of the text.
function parseAutoPipelineNote(note) {
  const text = note?.note ?? ''
  const version = text.match(/^Version (\d+) — /)
  const rest = version ? text.slice(version[0].length) : text
  const judged = rest.match(/^Judge score: (\d+)\/10 — /)
  const body = judged ? rest.slice(judged[0].length) : rest
  // Icons only mark the special notes, never a judge's verdict.
  const icon = judged ? null
    : /^Picked option/.test(text) ? '★'
    : /^Kept version/.test(text) ? '✓'
    : /^Stopped early/.test(text) ? '■'
    : /fresh version/.test(text) ? '↻'
    : /could not|failed/i.test(text) ? '!'
    : /is reading it/.test(text) ? '✎'
    : null
  return { stage: note?.stage ?? '', version: version ? Number(version[1]) : null, score: judged ? Number(judged[1]) : null, body, icon }
}

function autoPipelineScoreClass(score) {
  return score >= 7 ? 'is-good' : score >= 5 ? 'is-mid' : 'is-low'
}

function autoPipelineProgressPercent(stage) {
  const index = AUTO_PIPELINE_STAGE_ORDER.indexOf(stage)
  if (index < 0) return 5
  return Math.max(5, Math.round((index / (AUTO_PIPELINE_STAGE_ORDER.length - 1)) * 100))
}

// The floating, draggable "auto-pipeline" agent — lets an admin describe a
// concept and get a fully-generated project (through every screenplay scene)
// back as one downloadable PDF, without clicking through each stage
// manually. Position is a per-viewer convenience (localStorage only); the
// run itself lives server-side so a page refresh doesn't lose progress.
// A bar that is always visible, whichever project is open: what Adu is working on right now (he works on one project at a time).
function AduWorkBar({ currentUser, t, onOpenAdu, onOpenProject, appMode }) {
  const [work, setWork] = useState(null)
  useEffect(() => {
    if (currentUser?.role !== 'admin') return undefined
    let cancelled = false
    const load = () => fetch(`${BACKEND_URL}/api/adu/current`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!cancelled) setWork(d?.active ? d : null) }).catch(() => {})
    load()
    const timer = setInterval(load, 8000)
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [currentUser?.username, currentUser?.role])
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!work) return undefined
    const timer = setInterval(() => setTick((n) => n + 1), 1000) // the running time and "last moved" tick every second
    return () => clearInterval(timer)
  }, [work])
  if (!work) return null
  const names = t?.floatingAgentStageNames ?? {}
  const baseStage = work.waitingForYou ? 'Waiting for your approval' : (names[work.stage] ?? String(work.stage ?? '').replace(/_/g, ' '))
  const clockOf = (ms) => { const sec = Math.max(0, Math.floor(ms / 1000)); return sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${sec}s` }
  const startedMs = work.startedAt ? Date.parse(work.startedAt) : NaN
  const movedMs = work.movedAt ? Date.parse(work.movedAt) : NaN
  // when the agent says exactly what it is doing, say it: the step (n of 5), the detail (which part of how many), how long it has run and when it last moved
  const stage = work.stepLabel
    ? `step ${work.step} of ${work.stepOf}: ${work.stepLabel}${work.detail ? ` · ${work.detail}` : ''}${Number.isFinite(startedMs) && !work.waitingForYou ? ` · running ${clockOf(Date.now() - startedMs)}` : ''}${Number.isFinite(movedMs) && !work.waitingForYou ? ` · last moved ${clockOf(Date.now() - movedMs)} ago` : ''}`
    : baseStage
  const sameMode = appMode !== 'picker' && work.module === (appMode === 'ai' ? 'ai_movie' : 'film')
  return (
    <div className="adu-work-bar" role="status">
      <span className="adu-work-dot" aria-hidden="true" />
      <span className="adu-work-text"><strong>Adu is working on “{work.title}”</strong> — {stage}</span>
      <button type="button" className="adu-work-btn" onClick={() => onOpenAdu?.(work)}>Open Adu</button>
      {work.projectRef && sameMode && <button type="button" className="adu-work-btn" onClick={() => onOpenProject?.(work)}>Open project</button>}
      {work.waitingForYou && (work.requestId || work.runId) && (
        // a draft that waits for your approval keeps Adu busy (he does one project at a time): approve it in Adu, or stop it here
        <button type="button" className="adu-work-btn" onClick={async () => {
          if (!window.confirm(`Stop “${work.title}”? Nothing you already saved is deleted, and Adu becomes free for other work. You can always make a new draft later.`)) return
          const url = work.requestId ? `${BACKEND_URL}/api/drafts/requests/${work.requestId}/cancel` : `${BACKEND_URL}/api/auto-pipeline/${work.runId}/stop`
          try { await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }) } catch { /* the next refresh shows what is true */ }
          setWork(null)
        }}>Stop this draft</button>
      )}
    </div>
  )
}

// What a story run can do for the project: download its episode synopses, and show / set where it is saved as a draft.
function RunTools({ runId, status, draftCtx }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const filmDraft = draftCtx?.draft?.module === 'film' ? draftCtx.draft : null
  const state = status?.status
  useEffect(() => {
    if (!runId) return undefined
    let cancelled = false
    const load = () => fetch(`${BACKEND_URL}/api/drafts/run-link?runId=${runId}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!cancelled && d) setLink(d) }).catch(() => {})
    load()
    const timer = setInterval(load, 8000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [runId])
  async function saveAsDraft() {
    if (!filmDraft || busy) return
    setBusy(true); setNote('')
    try {
      const response = await fetch(`${BACKEND_URL}/api/drafts/link-run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId, parentDraftId: filmDraft.id }) })
      const data = await response.json().catch(() => ({}))
      setNote(response.ok ? 'Saved. It stays offline in "Being made" until the writing finishes.' : (data.error || 'That did not work.'))
      const next = await fetch(`${BACKEND_URL}/api/drafts/run-link?runId=${runId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      if (next) setLink(next)
    } catch { setNote('That did not work. Try again in a moment.') }
    setBusy(false)
  }
  async function makeOnline() {
    if (!link?.requestId || busy) return
    setBusy(true); setNote('')
    try {
      const response = await fetch(`${BACKEND_URL}/api/drafts/requests/${link.requestId}/make-draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await response.json().catch(() => ({}))
      setNote(response.ok ? `Done — it is now ${data.title ?? 'a draft'} in this project's Drafts. It fills in as the agent writes.` : (data.error || 'That did not work.'))
      const next = await fetch(`${BACKEND_URL}/api/drafts/run-link?runId=${runId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      if (next) setLink(next)
    } catch { setNote('That did not work. Try again in a moment.') }
    setBusy(false)
  }
  const hasStory = Boolean(status?.storyBible || status?.conceptId)
  return (
    <div className="floating-agent-section run-tools">
      {hasStory && (
        <>
          <a className="cancel-button floating-agent-download" href={`${BACKEND_URL}/api/auto-pipeline/${runId}/synopses-pdf`} target="_blank" rel="noreferrer">Download episode synopses (PDF)</a>
          <p className="dd-fine">Same PDF in a language: <a href={`${BACKEND_URL}/api/auto-pipeline/${runId}/synopses-pdf?lang=or`} target="_blank" rel="noreferrer">ଓଡ଼ିଆ</a> · <a href={`${BACKEND_URL}/api/auto-pipeline/${runId}/synopses-pdf?lang=hi`} target="_blank" rel="noreferrer">हिंदी</a> · <a href={`${BACKEND_URL}/api/auto-pipeline/${runId}/synopses-pdf?lang=en`} target="_blank" rel="noreferrer">English</a></p>
        </>
      )}
      {link?.linked ? (
        <p className="dd-fine">Saved as a draft of {link.parentTitle ? `the project of ${link.parentTitle}` : 'this project'}: {link.draft ? <strong>{link.draft.title}</strong> : 'being set up'} — {link.requestStatus === 'awaiting_final_approval' ? 'finished, waiting for your approval' : link.requestStatus === 'failed' ? 'stopped (open it in Drafts and press Retry)' : 'offline while it is written'}.
          {!link.online && link.requestStatus !== 'awaiting_final_approval' && <> <button type="button" className="choose-button" onClick={makeOnline} disabled={busy}>{busy ? 'Working…' : 'Make it my draft now'}</button></>}
          {link.draft && <> <button type="button" className="cancel-button" onClick={() => draftCtx?.openLinked?.(link.draft)}>Open so far</button></>}
          {draftCtx?.openDrafts && <> <button type="button" className="cancel-button" onClick={() => draftCtx.openDrafts()}>See in Drafts</button></>}</p>
      ) : filmDraft && ['running', 'awaiting_approval', 'completed', 'failed'].includes(state) ? (
        <>
          <p className="dd-fine">This story is not saved as a draft of this project yet.</p>
          <button type="button" className="choose-button" onClick={saveAsDraft} disabled={busy}>{busy ? 'Saving…' : 'Save as a new draft of this project'}</button>
        </>
      ) : null}
      {note && <p className="feedback-note">{note}</p>}
    </div>
  )
}

function FloatingAgentWidget({ currentUser, t, onRunCompleted, onOpenProject, draftCtx = null }) {
  useAduCommand()
  // hidden | arriving | shown | leaving
  const [aduPhase, setAduPhase] = useState(() => (readAduActive() ? 'shown' : 'hidden'))
  const [aduBubble, setAduBubble] = useState(null)
  const [trick, setTrick] = useState(null)
  useEffect(() => {
    let timer = null
    function onAdu(event) {
      clearTimeout(timer)
      if (event.detail?.active) {
        setAduPhase('arriving')
        setAduBubble('hello')
        timer = setTimeout(() => setAduPhase('shown'), 1400)
      } else {
        setAduPhase((phase) => (phase === 'hidden' ? 'hidden' : 'leaving'))
        setAduBubble('bye')
        timer = setTimeout(() => { setAduPhase('hidden'); setAduBubble(null) }, 1600)
      }
    }
    window.addEventListener(ADU_EVENT, onAdu)
    return () => { window.removeEventListener(ADU_EVENT, onAdu); clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (aduBubble !== 'hello') return undefined
    const timer = setTimeout(() => setAduBubble(null), 5000)
    return () => clearTimeout(timer)
  }, [aduBubble])
  const [position, setPosition] = useState(() => {
    try {
      const saved = localStorage.getItem(FLOATING_AGENT_POSITION_STORAGE_KEY)
      if (saved) return JSON.parse(saved)
    } catch {
      // ignore — fall through to default
    }
    // On a phone he starts at the bottom-left, out of the way of the page.
    return window.innerWidth < 600 ? { x: 8, y: window.innerHeight - 190 } : { x: 16, y: 90 }
  })
  // Kept on screen even when the window/phone is smaller than where he was put.
  const aduWidth = window.innerWidth < 600 ? 72 : 96
  const aduHeight = window.innerWidth < 600 ? 92 : 116
  const aduX = Math.min(Math.max(4, position.x), window.innerWidth - aduWidth - 4)
  const aduY = Math.min(Math.max(4, position.y), window.innerHeight - aduHeight - 4)
  const [isOpen, setIsOpen] = useState(false)
  // a big window for reading and checking: the panel can expand to nearly the whole screen (remembered on this device)
  const [aduExpanded, setAduExpandedState] = useState(() => { try { return localStorage.getItem('filmybase.aduExpanded') === '1' } catch { return false } })
  const setAduExpanded = (value) => { setAduExpandedState(value); try { localStorage.setItem('filmybase.aduExpanded', value ? '1' : '0') } catch { /* per-device convenience */ } }
  useEffect(() => {
    if (!isOpen || !aduExpanded) return undefined
    const onKey = (event) => { if (event.key === 'Escape') setAduExpanded(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isOpen, aduExpanded]) // eslint-disable-line react-hooks/exhaustive-deps
  // Adu is also the Auto Screenplay Agent for the open project: one tab for the project's drafts, one for writing a brand-new story
  const [aduTab, setAduTab] = useState(null) // null = follow whether a project is open
  const [aduRevisionId, setAduRevisionId] = useState(null) // a new-draft revision started from the chat: the classic panel opens on it
  const aduSelectionRef = useRef('')
  const [aduSelection, setAduSelection] = useState('')
  const [isDragging, setIsDragging] = useState(false)
  const dragOffset = useRef({ x: 0, y: 0 })
  const dragStart = useRef({ x: 0, y: 0 })
  const hasDraggedRef = useRef(false)

  const [concept, setConcept] = useState('')
  const [refAuto, setRefAuto] = useState(true) // let the agent look through the app for related projects
  const [refPicked, setRefPicked] = useState([]) // projects the person ticked
  const [formatType, setFormatType] = useState('vertical')
  const [synopsisMode, setSynopsisMode] = useState(false) // "I am giving the complete synopsis — keep my story flow"
  const [episodeCount, setEpisodeCount] = useState(60)
  const [episodeMinutes, setEpisodeMinutes] = useState(1.5)
  const [filmMinutes, setFilmMinutes] = useState(120)
  const [dialogueLanguage, setDialogueLanguage] = useState('or')
  const [downloadFormat, setDownloadFormat] = useState('pdf')
  const [downloadLanguage, setDownloadLanguage] = useState('or')

  const [runId, setRunId] = useState(() => {
    try {
      return localStorage.getItem(AUTO_PIPELINE_RUN_ID_STORAGE_KEY) || null
    } catch {
      return null
    }
  })
  const [status, setStatus] = useState(null)
  const [isStarting, setIsStarting] = useState(false)
  const [isResuming, setIsResuming] = useState(false)
  // Bumped whenever polling needs to be force-restarted for the SAME runId
  // (see handleResume) — the poll effect below stops its own interval once
  // a run reaches 'failed'/'completed' (no point polling a dead run), so
  // resuming that same run id would otherwise leave nothing left to ever
  // notice it's running again.
  const [pollNonce, setPollNonce] = useState(0)
  const [errorMessage, setErrorMessage] = useState(null)
  const [bibleNote, setBibleNote] = useState('')
  const [isSendingBible, setIsSendingBible] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [frameIndex, setFrameIndex] = useState(0)
  const statusRef = useRef(null)
  const notifiedRef = useRef(false)
  const runStartedAtRef = useRef(null)

  // localStorage's runId is per-BROWSER, so opening the app on a different
  // device (or a different browser) under the same login used to show a
  // blank "start a new one" form even while a run was actively in progress
  // elsewhere. On mount, ask the backend which run this same logged-in user
  // most recently started and adopt it — same account, same progress,
  // whichever device it's opened on.
  useEffect(() => {
    // The widget is admin-only (it renders nothing for other logins).
    if (currentUser?.role !== 'admin') return undefined
    let cancelled = false
    async function syncActiveRun() {
      try {
        const response = await fetch(`${BACKEND_URL}/api/auto-pipeline/runs`)
        if (!response.ok || cancelled) return
        const runs = await response.json()
        if (!Array.isArray(runs) || runs.length === 0) return
        const latestId = String(runs[0].id)
        setRunId((current) => (current === latestId ? current : latestId))
        try {
          localStorage.setItem(AUTO_PIPELINE_RUN_ID_STORAGE_KEY, latestId)
        } catch {
          // per-viewer convenience only
        }
      } catch {
        // network hiccup — keep whatever this device already had
      }
    }
    syncActiveRun()
    return () => {
      cancelled = true
    }
  }, [currentUser?.username])

  const poseState =
    status?.status === 'running' ? 'working'
      : status?.status === 'completed' || status?.status === 'awaiting_approval' || status?.status === 'approved' ? 'done'
      : status?.status === 'failed' ? 'failed' : 'idle'
  const currentFrames = floatingAgentFramesFor(poseState)

  // Cycles the character frames continuously — faster while a run is
  // actively working, slower (a lazy idle sway) otherwise, so the button
  // always visibly reads as "alive", never a frozen picture. Resets to
  // frame 0 whenever the pose set itself changes, so it doesn't start
  // mid-way through a different pose's frame count.
  useEffect(() => {
    setFrameIndex(0)
  }, [poseState])

  useEffect(() => {
    if (document.documentElement.dataset.perf === 'light') return undefined // Light mode: Adu stands still
    const speed = poseState === 'working' ? 260 : poseState === 'done' ? 350 : 900
    const frameCount = currentFrames.length
    const interval = setInterval(() => setFrameIndex((i) => (i + 1) % frameCount), speed)
    return () => clearInterval(interval)
  }, [poseState])

  // While on screen and not busy working, Adu does a random trick every 4–8 seconds.
  useEffect(() => {
    if (aduPhase !== 'shown' || poseState === 'working' || isDragging) return undefined
    let timer = null
    const schedule = () => {
      timer = setTimeout(() => {
        setTrick((previous) => {
          const choices = ADU_TRICKS.filter((name) => name !== previous)
          return choices[Math.floor(Math.random() * choices.length)]
        })
        schedule()
      }, 4000 + Math.random() * 4000)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [aduPhase, poseState, isDragging])

  // A visible, always-moving elapsed-time counter — independent of the
  // 4s status poll — so the panel never looks frozen even during a long
  // single Gemini call between polls (a judge-loop round can run a minute
  // or more with no progressStage change at all).
  useEffect(() => {
    if (status?.status !== 'running') return undefined
    const interval = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [status?.status])

  useEffect(() => {
    if (!runId) return undefined
    let cancelled = false

    async function poll() {
      try {
        const response = await fetch(`${BACKEND_URL}/api/auto-pipeline/${runId}/status`)
        const data = await response.json()
        if (cancelled) return
        if (!response.ok) {
          setErrorMessage(`${data.error || t.genericError}\n[Technical: reading the run's progress — HTTP ${response.status}]`)
          return
        }
        setErrorMessage((m) => (m && m.includes("reading the run's progress") ? null : m))
        setStatus(data)
        statusRef.current = data.status
        if (!runStartedAtRef.current && data.createdAt) {
          runStartedAtRef.current = new Date(data.createdAt).getTime()
        }
        if (data.status === 'completed' && !notifiedRef.current) {
          notifiedRef.current = true
          onRunCompleted?.(data)
        }
      } catch (error) {
        // show the real reason (no connection, the server waking up, a page that is not the app's own answer), not only "Oops"
        if (!cancelled) setErrorMessage(`${t.genericError}\n[Technical: reading the run's progress — ${error?.name ?? 'Error'}: ${String(error?.message ?? 'no connection').slice(0, 120)}]`)
      }
    }

    poll()
    const interval = setInterval(() => {
      if (statusRef.current === 'completed' || statusRef.current === 'failed' || statusRef.current === 'approved') {
        clearInterval(interval)
        return
      }
      poll()
    }, 4000)

    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [runId, pollNonce, t.genericError, onRunCompleted])

  function handlePointerDown(e) {
    // remember what text was selected on the page BEFORE the click, so "rewrite this" knows what "this" is
    try { aduSelectionRef.current = String(window.getSelection?.()?.toString() ?? '').trim().slice(0, 1500) } catch { aduSelectionRef.current = '' }
    setIsDragging(true)
    hasDraggedRef.current = false
    dragStart.current = { x: e.clientX, y: e.clientY }
    dragOffset.current = { x: e.clientX - aduX, y: e.clientY - aduY }
  }

  useEffect(() => {
    if (!isDragging) return undefined

    function handleMove(e) {
      if (Math.abs(e.clientX - dragStart.current.x) > 5 || Math.abs(e.clientY - dragStart.current.y) > 5) {
        hasDraggedRef.current = true
      }
      setPosition({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
    }
    function handleUp() {
      setIsDragging(false)
      setPosition((current) => {
        try {
          localStorage.setItem(FLOATING_AGENT_POSITION_STORAGE_KEY, JSON.stringify(current))
        } catch {
          // per-viewer convenience only — fine if it can't persist
        }
        return current
      })
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
  }, [isDragging])

  function handleButtonClick() {
    if (hasDraggedRef.current) return
    if (!isOpen) setAduSelection(aduSelectionRef.current)
    setIsOpen((v) => !v)
  }
  // "Review revision" on the Drafts list calls Adu: wake him, open his panel on the project tab, show that revision
  useEffect(() => {
    if (!draftCtx?.openRequestId) return
    try { localStorage.setItem(ADU_ACTIVE_STORAGE_KEY, '1') } catch { /* per-browser convenience */ }
    window.dispatchEvent(new CustomEvent(ADU_EVENT, { detail: { active: true } }))
    setAduTab('project'); setIsOpen(true)
  }, [draftCtx?.openRequestId])
  // the "Adu is working on…" bar asks Adu to open on his current work
  useEffect(() => {
    if (!draftCtx?.openAduNonce) return
    try { localStorage.setItem(ADU_ACTIVE_STORAGE_KEY, '1') } catch { /* per-browser convenience */ }
    window.dispatchEvent(new CustomEvent(ADU_EVENT, { detail: { active: true } }))
    setAduTab('new'); setIsOpen(true)
  }, [draftCtx?.openAduNonce])
  // the Speak orb / 💬 badge of AI Movie ask for Adu's chat
  useEffect(() => {
    if (!draftCtx?.openTalkNonce) return
    try { localStorage.setItem(ADU_ACTIVE_STORAGE_KEY, '1') } catch { /* per-browser convenience */ }
    window.dispatchEvent(new CustomEvent(ADU_EVENT, { detail: { active: true } }))
    setAduTab('talk'); setIsOpen(true)
  }, [draftCtx?.openTalkNonce])
  useEffect(() => { if (!isOpen) draftCtx?.onAduClosed?.() }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleStart() {
    if (!concept.trim()) return
    setIsStarting(true)
    setErrorMessage(null)
    try {
      const format =
        formatType === 'film'
          ? { type: 'film', runtimeMinutes: Number(filmMinutes) || 120 }
          : { type: formatType, episodeCount: Number(episodeCount), episodeMinutes: Number(episodeMinutes) }

      const response = await fetch(`${BACKEND_URL}/api/auto-pipeline/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concept, format, dialogueLanguage, autoReferences: refAuto, references: refPicked.map(({ kind, id }) => ({ kind, id })), parentDraftId: draftCtx?.draft?.module === 'film' ? draftCtx.draft.id : undefined, synopsisMode: synopsisMode && formatType !== 'vertical' }),
      })
      const data = await response.json()
      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsStarting(false)
        return
      }
      notifiedRef.current = false
      runStartedAtRef.current = Date.now()
      setStatus(null)
      setRunId(String(data.runId))
      try {
        localStorage.setItem(AUTO_PIPELINE_RUN_ID_STORAGE_KEY, String(data.runId))
      } catch {
        // per-viewer convenience only
      }
    } catch {
      setErrorMessage(t.genericError)
    }
    setIsStarting(false)
  }


  // The backend can be waking up or restarting (free hosting): retry a few times instead of showing an error.
  // Returns { ok, status, data } or null if the server never answered.
  // STOP Adu while he is writing: what he has written is kept; "Pick up where it broke" resumes it
  const [isStopping, setIsStopping] = useState(false)
  async function handleStop() {
    if (!runId || isStopping) return
    if (!window.confirm('Stop Adu now? What he has written so far is kept, and you can resume it or start a new story.')) return
    setIsStopping(true); setErrorMessage(null)
    const result = await postWithRetry(`${BACKEND_URL}/api/auto-pipeline/${runId}/stop`)
    if (!result || !result.ok) setErrorMessage(describeFailure('stop', result))
    else { notifiedRef.current = false; statusRef.current = null; setPollNonce((n) => n + 1) }
    setIsStopping(false)
  }
  // Accept / Reject on Adu's suggested changes to the user's own synopsis
  async function decideSynopsis(payload) {
    if (!runId || isSendingBible) return
    setIsSendingBible(true); setErrorMessage(null)
    const result = await postWithRetry(`${BACKEND_URL}/api/auto-pipeline/${runId}/synopsis-decisions`, payload)
    if (!result || !result.ok) setErrorMessage(describeFailure('answer', result))
    else setStatus((previous) => (previous ? { ...previous, storyBible: result.data.storyBible } : previous))
    setIsSendingBible(false)
  }
  // the review is long: open the big window by itself the first time it appears (the user can collapse it)
  const autoExpandedRef = useRef(null)
  useEffect(() => {
    if (!isOpen || !runId || status?.status !== 'awaiting_approval' || !status?.storyBible?.synopsisMode) return
    if (autoExpandedRef.current === runId) return
    autoExpandedRef.current = runId
    setAduExpanded(true)
  }, [isOpen, runId, status?.status, status?.storyBible?.synopsisMode]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastProblemRef = useRef('')
  async function postWithRetry(url, body) {
    const waits = [0, 3000, 7000, 15000, 25000]
    lastProblemRef.current = ''
    for (let i = 0; i < waits.length; i += 1) {
      if (waits[i]) {
        setErrorMessage(`The server is waking up — trying again (${i}/${waits.length - 1})…${lastProblemRef.current ? ` [${lastProblemRef.current}]` : ''}`)
        await new Promise((resolve) => setTimeout(resolve, waits[i]))
      }
      try {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
        const raw = await response.text()
        let data = null
        try { data = JSON.parse(raw) } catch { data = null }
        // the app's own answers are JSON (success or a real message): stop here. A gateway page (not JSON) means it is restarting: try again
        if (data) return { ok: response.ok, status: response.status, data }
        lastProblemRef.current = `HTTP ${response.status}, not a normal reply: ${raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'empty'}`
      } catch (error) {
        lastProblemRef.current = `${error?.name ?? 'Error'}: ${error?.message ?? 'no connection'}`
      }
    }
    return null
  }

  // The exact reason, so a failure can be diagnosed from a screenshot
  function describeFailure(action, result) {
    let host = BACKEND_URL
    try { host = new URL(BACKEND_URL).host } catch { /* keep as is */ }
    if (!result) return `${t.genericError}\n[Technical: ${action} — no usable reply from ${host} after 5 tries. Last problem: ${lastProblemRef.current || 'unknown'}]`
    return `${result.data?.error || t.genericError}\n[Technical: ${action} — HTTP ${result.status} from ${host}${result.data?.error ? '' : `, reply: ${JSON.stringify(result.data).slice(0, 120)}`}]`
  }

  async function handleResume() {
    if (!runId) return
    setIsResuming(true)
    setErrorMessage(null)
    const result = await postWithRetry(`${BACKEND_URL}/api/auto-pipeline/${runId}/resume`)
    if (!result || !result.ok) setErrorMessage(describeFailure('resume', result))
    else {
      setErrorMessage(null)
      notifiedRef.current = false
      statusRef.current = null
      setStatus(null)
      setPollNonce((n) => n + 1)
    }
    setIsResuming(false)
  }

  // Approve the Story Bible, or send a note for the Brain to revise it.
  async function handleBibleAction(action) {
    if (!runId) return
    setIsSendingBible(true)
    setErrorMessage(null)
    const result = await postWithRetry(`${BACKEND_URL}/api/auto-pipeline/${runId}/${action === 'approve' ? 'bible-approve' : 'bible-note'}`, action === 'note' ? { note: bibleNote } : {})
    if (!result || (!result.ok && !/isn't waiting/.test(result.data.error ?? ''))) setErrorMessage(describeFailure(action === 'approve' ? 'approve' : 'note', result))
    else {
      // success, or an earlier try had already gone through (it is no longer waiting): just refresh
      setErrorMessage(null)
      if (action === 'note') setBibleNote('')
      statusRef.current = null
      setPollNonce((n) => n + 1)
    }
    setIsSendingBible(false)
  }

  async function handleStartNew() {
    // Adu works on one project at a time: a story that is only waiting for you can be dropped, one he is writing cannot
    if (status?.status === 'running') { setErrorMessage('Adu is writing this one right now. Wait until he finishes or stops, then start a new story.'); return }
    if (status?.status === 'awaiting_approval' && runId) {
      if (!window.confirm('Adu is waiting for your approval of this story. Start a new story and drop this one?')) return
      try { await fetch(`${BACKEND_URL}/api/auto-pipeline/${runId}/abandon`, { method: 'POST' }) } catch { /* the server will still refuse a second story until this one is dropped */ }
    }
    setRunId(null)
    setStatus(null)
    setErrorMessage(null)
    setConcept('')
    setRefPicked([])
    runStartedAtRef.current = null
    try {
      localStorage.removeItem(AUTO_PIPELINE_RUN_ID_STORAGE_KEY)
    } catch {
      // per-viewer convenience only
    }
  }

  if (currentUser?.role !== 'admin' || aduPhase === 'hidden') return null

  return (
    <>
      <button
        type="button"
        className={`floating-agent-button floating-agent-pose-${poseState} adu-${aduPhase}`}
        style={{ left: aduX, top: aduY }}
        onPointerDown={handlePointerDown}
        onClick={handleButtonClick}
        title={t.floatingAgentTitle}
      >
        <span
          key={trick ?? 'none'}
          className={`adu-body${trick && aduPhase === 'shown' && poseState !== 'working' ? ` adu-trick-${trick}` : ''}`}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) setTrick(null) }}
        >
          <img src={currentFrames[frameIndex] ?? currentFrames[0]} alt="" className="floating-agent-image" draggable="false" />
        </span>
        {(aduPhase === 'arriving' || poseState === 'done') && (
          <span className="adu-sparkles" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => <i key={i} style={{ '--i': i }} />)}
          </span>
        )}
        {poseState === 'working' && (
          <span className="adu-orbit" aria-hidden="true"><i /><i /><i /></span>
        )}
        <span className="adu-shadow" aria-hidden="true" />
      </button>
      {aduBubble && (
        <div
          className="adu-bubble"
          style={{ left: Math.max(8, Math.min(aduX, window.innerWidth - 240)), top: aduY + (aduY < window.innerHeight / 2 ? aduHeight + 2 : -64) }}
        >
          {aduBubble === 'hello' ? t.aduHello : t.aduBye}
        </div>
      )}

      {isOpen && (() => {
        // Opens below the button when it's in the top half of the screen,
        // above it otherwise, and never runs off the screen edges.
        const width = Math.min(400, window.innerWidth - 32)
        const left = Math.min(Math.max(16, aduX), window.innerWidth - width - 16)
        const below = aduY < window.innerHeight / 2
        const panelStyle = below
          ? { left, width, top: aduY + aduHeight, maxHeight: Math.max(260, window.innerHeight - aduY - aduHeight - 16) }
          : { left, width, bottom: window.innerHeight - aduY + 12, maxHeight: Math.max(260, aduY - 28) }
        const notes = (status?.reviewNotes ?? []).map(parseAutoPipelineNote)
        const bestScoreFor = (stage) => {
          const scores = notes.filter((n) => n.stage === stage && n.score !== null).map((n) => n.score)
          return scores.length > 0 ? Math.max(...scores) : null
        }
        const currentIndex = status?.status === 'approved'
          ? AUTO_PIPELINE_STAGE_ORDER.indexOf('story-bible') + 1
          : AUTO_PIPELINE_STAGE_ORDER.indexOf(status?.progressStage)
        const timelineStages = runUsesStoryBrain(status?.format)
          ? AUTO_PIPELINE_TIMELINE_STAGES
          : AUTO_PIPELINE_TIMELINE_STAGES.filter((stage) => !STORY_BRAIN_STAGES.includes(stage))
        const stageState = (stage) => {
          if (status?.status === 'completed') return 'done'
          if (status?.status === 'awaiting_approval' && stage === 'story-bible') return 'current'
          const index = AUTO_PIPELINE_STAGE_ORDER.indexOf(stage)
          if (index < currentIndex) return 'done'
          if (index === currentIndex) return status?.status === 'failed' ? 'failed' : 'current'
          return 'upcoming'
        }
        const elapsedSeconds = status?.status === 'running'
          ? (runStartedAtRef.current ? Math.max(0, Math.floor((nowTick - runStartedAtRef.current) / 1000)) : null)
          : status?.createdAt && status?.updatedAt
            ? Math.max(0, Math.round((new Date(status.updatedAt) - new Date(status.createdAt)) / 1000))
            : null
        const statusLabel = status?.status === 'running' ? t.floatingAgentStatusWorking
          : status?.status === 'completed' ? t.floatingAgentStageNames.done
          : status?.status === 'failed' ? t.floatingAgentStatusStopped
          : status?.status === 'awaiting_approval' ? t.floatingAgentStatusAwaiting
          : status?.status === 'approved' ? t.floatingAgentStatusApproved
          : null

        const projectMode = Boolean(draftCtx?.draft)
        // while a story run is working, waiting for you, or stopped, Adu opens on that run by default
        const runNeedsYou = ['running', 'awaiting_approval', 'failed'].includes(status?.status)
        // In AI Movie the old command box ("This project") is retired: the chat does everything it did. Only its revision view stays, because a new draft's approval
        // steps (the revised synopsis, the final approval) live there — it opens from the chat's card and "Back" returns to the chat.
        const aiDraft = projectMode && ['ai_movie', 'film'].includes(draftCtx.draft.module)
        const revisionOpen = aiDraft && Boolean(aduRevisionId ?? draftCtx.openRequestId)
        let tab = projectMode ? (aduTab ?? (runNeedsYou ? 'new' : aiDraft ? 'talk' : 'project')) : 'new'
        if (aiDraft && tab === 'project' && !revisionOpen) tab = 'talk'
        const runBadge = status?.status === 'running' ? '● writing' : status?.status === 'awaiting_approval' ? '● needs your approval' : status?.status === 'failed' ? '● stopped' : ''
        const tabs = projectMode ? (
          <div className="floating-agent-tabs" role="tablist" aria-label="What Adu works on">
            {aiDraft && <button type="button" role="tab" aria-selected={tab === 'talk'} className={tab === 'talk' ? 'on' : ''} onClick={() => setAduTab('talk')}>💬 Talk to Adu</button>}
            {(!aiDraft || revisionOpen) && <button type="button" role="tab" aria-selected={tab === 'project'} className={tab === 'project' ? 'on' : ''} onClick={() => setAduTab('project')}>{aiDraft ? '📋 New draft' : 'This project'}</button>}
            <button type="button" role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'on' : ''} onClick={() => setAduTab('new')}>Write a new story{runBadge && <small className="floating-agent-tab-badge"> {runBadge}</small>}</button>
          </div>
        ) : null
        if (tab === 'project' || tab === 'talk') {
          return (
            <>
            {aduExpanded && <div className="adu-backdrop" onClick={() => setAduExpanded(false)} aria-hidden="true" />}
            <div className={`floating-agent-panel${aduExpanded ? ' is-expanded' : ''}`} style={panelStyle}>
              <div className="floating-agent-header">
                <img src={currentFrames[frameIndex] ?? currentFrames[0]} alt="" className={`floating-agent-header-character floating-agent-pose-${poseState}`} draggable="false" />
                <div className="floating-agent-header-text"><strong>{t.floatingAgentTitle}</strong><span className="floating-agent-concept">Works on the project that is open</span></div>
                <button type="button" className="floating-agent-expand" onClick={() => setAduExpanded(!aduExpanded)} aria-pressed={aduExpanded} title={aduExpanded ? 'Back to the small window' : 'Open in a big window'}>{aduExpanded ? 'Collapse' : 'Expand'}</button>
                <button type="button" className="floating-agent-close" onClick={() => setIsOpen(false)} aria-label="Close">×</button>
              </div>
              {tabs}
              <div className="floating-agent-embed">
                {tab === 'talk' ? (
                  <ErrorBoundary inline><AduChat backendUrl={BACKEND_URL} projectId={draftCtx.draft.projectRef} module={draftCtx.draft.module} pendingMessage={draftCtx.pendingMessage} onPendingSent={draftCtx.onPendingSent} language={draftCtx.language} getContext={draftCtx.getContext} selection={aduSelection} InputComponent={MicTextarea} onAllDrafts={() => draftCtx.onOpenDraft?.('dashboard')}
                    renderAction={(p) => <AduAction {...p} ctx={{ backendUrl: BACKEND_URL, projectId: draftCtx.draft.projectRef, module: draftCtx.draft.module, draft: draftCtx.draft, getContext: draftCtx.getContext, onApplied: draftCtx.onApplied, onSendToChat: draftCtx.onSendToChat, onOpenDraft: (what, extra) => { if (what !== 'dashboard' && what !== 'compare') setIsOpen(false); draftCtx.onOpenDraft?.(what, extra) }, onOpenRevision: (id) => { setAduRevisionId(id); setAduTab('project') } }} />} /></ErrorBoundary>
                ) : (
                <ErrorBoundary inline><Suspense fallback={null}><DraftAgentPanel embedded backendUrl={BACKEND_URL} draft={draftCtx.draft} getContext={draftCtx.getContext} InputComponent={MicTextarea} initialSelection={aduSelection}
                  key={aduRevisionId ?? 'panel'} initialRequestId={aduRevisionId ?? draftCtx.openRequestId ?? null} onClose={() => setIsOpen(false)} onOpenDraft={(what, extra) => { if (what !== 'dashboard' && what !== 'compare') setIsOpen(false); draftCtx.onOpenDraft?.(what, extra) }} onApplied={draftCtx.onApplied} onRevisionClosed={aiDraft ? () => { setAduRevisionId(null); setAduTab('talk') } : undefined} /></Suspense></ErrorBoundary>
                )}
              </div>
            </div>
          </>
          )
        }

        return (
          <>
          {aduExpanded && <div className="adu-backdrop" onClick={() => setAduExpanded(false)} aria-hidden="true" />}
          <div className={`floating-agent-panel${status?.status ? ` is-${status.status}` : ''}${aduExpanded ? ' is-expanded' : ''}`} style={panelStyle}>
            <div className="floating-agent-header">
              <img src={currentFrames[frameIndex] ?? currentFrames[0]} alt="" className={`floating-agent-header-character floating-agent-pose-${poseState}`} draggable="false" />
              <div className="floating-agent-header-text">
                <strong>{t.floatingAgentTitle}</strong>
                {runId && status?.conceptText && <span className="floating-agent-concept">{status.conceptText}</span>}
              </div>
              {statusLabel && <span className={`floating-agent-status-pill is-${status.status}`}>{statusLabel}</span>}
              <button type="button" className="floating-agent-expand" onClick={() => setAduExpanded(!aduExpanded)} aria-pressed={aduExpanded} title={aduExpanded ? 'Back to the small window' : 'Open in a big window'}>{aduExpanded ? 'Collapse' : 'Expand'}</button>
                <button type="button" className="floating-agent-close" onClick={() => setIsOpen(false)} aria-label="Close">×</button>
            </div>
            {tabs}

            {!runId && (
              <div className="floating-agent-form">
                <label className="synopsis-switch">
                  <input type="checkbox" checked={synopsisMode && formatType !== 'vertical'} disabled={formatType === 'vertical'} onChange={() => setSynopsisMode((v) => !v)} />
                  <span><strong>I'm giving the complete synopsis — keep my story flow</strong> <small>(मैं पूरा synopsis दे रहा हूँ — मेरा story flow रखो)</small>{formatType === 'vertical' && <small> Choose Film or Web series to use this.</small>}</span>
                </label>
                <MicTextarea
                  placeholder={synopsisMode && formatType !== 'vertical' ? 'Paste your complete synopsis here. Start each episode with a heading like “Episode 1”, “एपिसोड 2”…' : t.floatingAgentConceptPlaceholder}
                  value={concept}
                  onChange={(e) => setConcept(e.target.value)}
                />
                <PdfUploadButton backendUrl={BACKEND_URL} text={concept} onText={setConcept} />
                <WorkspaceSources backendUrl={BACKEND_URL} idea={concept} auto={refAuto} onAuto={setRefAuto} picked={refPicked} onPicked={setRefPicked} />
                <select value={formatType} onChange={(e) => setFormatType(e.target.value)}>
                  <option value="vertical">{t.verticalDramaOption}</option>
                  <option value="series">{t.seriesOption}</option>
                  <option value="film">{t.filmOption}</option>
                </select>
                {formatType === 'film' ? (
                  <label className="floating-agent-field">
                    <span>{t.floatingAgentFilmMinutesLabel}</span>
                    <input type="number" min="1" value={filmMinutes} onChange={(e) => setFilmMinutes(e.target.value)} />
                  </label>
                ) : (
                  <div className="floating-agent-row">
                    <label className="floating-agent-field">
                      <span>{t.episodeCountLabel}</span>
                      <input type="number" min="1" value={episodeCount} onChange={(e) => setEpisodeCount(e.target.value)} />
                    </label>
                    <label className="floating-agent-field">
                      <span>{t.episodeMinutesLabel}</span>
                      <input type="number" min="0.1" step="0.1" value={episodeMinutes} onChange={(e) => setEpisodeMinutes(e.target.value)} />
                    </label>
                  </div>
                )}
                <select value={dialogueLanguage} onChange={(e) => setDialogueLanguage(e.target.value)}>
                  <option value="en">{t.dialogueLanguageEnglish}</option>
                  <option value="or">{t.dialogueLanguageOdia}</option>
                  <option value="hi">{t.dialogueLanguageHindi}</option>
                </select>
                {errorMessage && <p className="feedback-note">{errorMessage}</p>}
                <button type="button" className="choose-button" onClick={handleStart} disabled={isStarting || !concept.trim()}>
                  {isStarting ? t.floatingAgentStarting : t.floatingAgentStartButton}
                </button>
              </div>
            )}

            {runId && status && (
              <>
                <UsedSources sources={status.referenceSources} />
                <RunTools runId={runId} status={status} draftCtx={draftCtx} />
                {status.status === 'running' && (
                  <div className="floating-agent-now">
                    <div className="floating-agent-progress-bar">
                      <div className="floating-agent-progress-fill" style={{ width: `${autoPipelineProgressPercent(status.progressStage)}%` }} />
                    </div>
                    <p className="floating-agent-stage-line">
                      <span className="floating-agent-spinner" aria-hidden="true" />
                      <span>{t.floatingAgentStageNames[status.progressStage] ?? status.progressStage}</span>
                      {elapsedSeconds !== null && <span className="floating-agent-elapsed">{t.aiMovieShortDuration(elapsedSeconds / 60)}</span>}
                    </p>
                    <div className="floating-agent-row">
                      <button type="button" className="cancel-button" onClick={handleStop} disabled={isStopping}>{isStopping ? 'Stopping…' : 'Stop Adu'}</button>
                    </div>
                    {errorMessage && <p className="feedback-note">{errorMessage}</p>}
                  </div>
                )}

                {(status.status === 'awaiting_approval' || status.status === 'approved') && status.storyBible && (
                  <div className="floating-agent-done story-bible-block">
                    <p className="floating-agent-done-title">{status.status === 'approved' ? t.bibleApprovedLabel : (status.storyBible?.synopsisMode ? 'Adu has checked your synopsis. Accept or reject his suggested changes, then approve.' : t.bibleReadyLabel)}</p>
                    {status.storyBible.synopsisMode
                      ? <SynopsisReview bible={status.storyBible} busy={isSendingBible || status.status !== 'awaiting_approval'} onDecide={decideSynopsis} />
                      : <StoryBibleSummary bible={status.storyBible} t={t} />}
                    <a className="cancel-button floating-agent-download" href={`${BACKEND_URL}/api/auto-pipeline/${runId}/story-bible`} target="_blank" rel="noreferrer">
                      {t.bibleOpenFullButton}
                    </a>
                    {status.status === 'awaiting_approval' && (
                      <>
                        <button type="button" className="choose-button" onClick={() => handleBibleAction('approve')} disabled={isSendingBible}>
                          {t.bibleApproveButton}
                        </button>
                        {!status.storyBible.synopsisMode && (
                          <>
                            <MicTextarea placeholder={t.bibleNotePlaceholder} value={bibleNote} onChange={(e) => setBibleNote(e.target.value)} />
                            <button type="button" className="cancel-button" onClick={() => handleBibleAction('note')} disabled={isSendingBible || !bibleNote.trim()}>
                              {isSendingBible ? t.bibleSending : t.bibleSendNoteButton}
                            </button>
                          </>
                        )}
                      </>
                    )}
                    {errorMessage && <p className="feedback-note">{errorMessage}</p>}
                    <button type="button" className="cancel-button" onClick={handleStartNew}>
                      {t.floatingAgentNewRunButton}
                    </button>
                  </div>
                )}

                {status.status === 'completed' && (
                  <div className="floating-agent-done">
                    <p className="floating-agent-done-title">
                      {t.floatingAgentDoneLabel}
                      {elapsedSeconds !== null && <span className="floating-agent-elapsed"> · {t.aiMovieShortDuration(elapsedSeconds / 60)}</span>}
                    </p>
                    {status.conceptId && onOpenProject && (
                      <button type="button" className="choose-button" onClick={() => { onOpenProject(status.conceptId); setIsOpen(false) }}>
                        {t.floatingAgentOpenProjectButton}
                      </button>
                    )}
                    <div className="floating-agent-row">
                      <select value={downloadFormat} onChange={(e) => setDownloadFormat(e.target.value)}>
                        <option value="pdf">{t.floatingAgentFormatPdf}</option>
                        <option value="docx">{t.floatingAgentFormatWord}</option>
                      </select>
                      <select value={downloadLanguage} onChange={(e) => setDownloadLanguage(e.target.value)}>
                        <option value="or">{t.dialogueLanguageOdia}</option>
                        <option value="hi">{t.dialogueLanguageHindi}</option>
                        <option value="en">{t.dialogueLanguageEnglish}</option>
                      </select>
                    </div>
                    <a
                      className="cancel-button floating-agent-download"
                      href={`${BACKEND_URL}/api/auto-pipeline/${runId}/screenplay-${downloadFormat}?lang=${downloadLanguage}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {downloadLanguage === 'or' ? t.floatingAgentDownloadButton : t.floatingAgentTranslateDownloadButton}
                    </a>
                    <button type="button" className="cancel-button" onClick={handleStartNew}>
                      {t.floatingAgentNewRunButton}
                    </button>
                  </div>
                )}

                {status.status === 'failed' && (
                  <div className="floating-agent-done">
                    <p className="feedback-note">{status.error}</p>
                    {/* shown for every stopped run, including one that stopped while the Story Brain was still designing (no project yet) */}
                    <button type="button" className="choose-button" onClick={handleResume} disabled={isResuming}>
                      {isResuming ? t.floatingAgentResuming : t.floatingAgentResumeButton}
                    </button>
                    {errorMessage && <p className="feedback-note">{errorMessage}</p>}
                    <button type="button" className="cancel-button" onClick={handleStartNew}>
                      {t.floatingAgentNewRunButton}
                    </button>
                  </div>
                )}
                <div className="floating-agent-section">
                  <p className="floating-agent-section-title">{t.floatingAgentTimelineTitle}</p>
                  <ol className="floating-agent-timeline">
                    {timelineStages.map((stage) => {
                      const state = stageState(stage)
                      // The script editor scores each sequence separately, so
                      // one "best" number would hide the weaker sequences.
                      const best = stage === 'sequence-review' ? null : bestScoreFor(stage)
                      return (
                        <li key={stage} className={`floating-agent-timeline-item is-${state}`}>
                          <span className="floating-agent-timeline-dot" aria-hidden="true">{state === 'done' ? '✓' : state === 'failed' ? '!' : ''}</span>
                          <span className="floating-agent-timeline-name">{t.floatingAgentStageNames[stage] ?? stage}</span>
                          {best !== null && <span className={`floating-agent-score ${autoPipelineScoreClass(best)}`}>{best}/10</span>}
                        </li>
                      )
                    })}
                  </ol>
                </div>

                {notes.length > 0 && (
                  <div className="floating-agent-section">
                    <p className="floating-agent-section-title">{t.floatingAgentNotesTitle}</p>
                    <ul className="floating-agent-feed">
                      {notes.slice().reverse().map((n, i) => (
                        <li key={notes.length - i} className="floating-agent-feed-item">
                          <div className="floating-agent-feed-meta">
                            <span className="floating-agent-feed-stage">{t.floatingAgentStageNames[n.stage] ?? n.stage}</span>
                            {n.version !== null && <span className="floating-agent-feed-version">v{n.version}</span>}
                            {n.score !== null && <span className={`floating-agent-score ${autoPipelineScoreClass(n.score)}`}>{n.score}/10</span>}
                            {n.icon && <span className="floating-agent-feed-icon" aria-hidden="true">{n.icon}</span>}
                          </div>
                          <p className="floating-agent-feed-text">{n.body}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              </>
            )}

            {runId && !status && !errorMessage && <p className="sidebar-section-note">{t.loadingLabel}</p>}
            {runId && errorMessage && <p className="feedback-note">{errorMessage}</p>}
          </div>
        </>
        )
      })()}
    </>
  )
}

function SceneRows({ scenes, t, language, episodeIndex, screenplay }) {
  let lastAct = null

  return scenes.map((scene, index) => {
    const showActHeader = scene.actNumber !== lastAct
    lastAct = scene.actNumber
    const actLabel =
      scene.actNumber === 1 ? t.setupLabel : scene.actNumber === 2 ? t.confrontationLabel : t.resolutionLabel
    const timeLabel = scene.timeOfDay === 'NIGHT' ? t.nightLabel : t.dayLabel

    return (
      <div key={index} className="scene-row">
        {showActHeader && <h4 className="scene-act-header">{actLabel}</h4>}
        <p className="scene-heading">
          {t.sceneLabel} {scene.sceneNumber ? cleanSceneNumber(scene.sceneNumber) : index + 1} — {scene.intExt}. {scene.location[language]} — {timeLabel}
          {typeof scene.estimatedMinutes === 'number' ? ` (${t.approxMinutesUnit(scene.estimatedMinutes)})` : ''}
        </p>
        {scene.purpose && (
          <span className={`scene-purpose-badge scene-purpose-${scene.purpose}`}>
            {t.scenePurposeLabels[scene.purpose]}
          </span>
        )}
        <p>{scene.oneLiner[language]}</p>
        {scene.turn && <p className="scene-turn">{t.sceneTurnLabel}: {scene.turn[language]}</p>}
        <ScreenplayBlock episodeIndex={episodeIndex} sceneIndex={index} t={t} language={language} screenplay={screenplay} />
      </div>
    )
  })
}

// The character-name line above a dialogue block, exactly as a real
// screenplay prints it: the name, then (V.O.)/(O.S.) if set, then (CONT'D)
// when the same character is picking up again after an action line
// interrupted their speech -- standard format, worked out here rather than
// asked of the AI.
function aiMovieDialogueCharacterCue(blocks, blockIndex) {
  const block = blocks[blockIndex]
  let cue = block.character ?? ''
  if (block.extension) cue += ` (${block.extension})`
  let sawActionBetween = false
  for (let i = blockIndex - 1; i >= 0; i--) {
    if (blocks[i].type !== 'dialogue') {
      sawActionBetween = true
      continue
    }
    if (blocks[i].character === block.character && sawActionBetween) cue += " (CONT'D)"
    break
  }
  return cue
}

// Finds the scene a Script Doctor note is still about, by the heading it
// remembered at review time -- preferring its original position, then any
// scene with that heading. -1 means the scene has changed since the review,
// so the fix must not be applied to whatever now sits in that position.
function aiMovieDoctorNoteSceneIndex(scenes, note) {
  const key = (heading) => (heading ?? '').trim().toUpperCase()
  if (!Array.isArray(scenes) || !note?.sceneHeading) return -1
  const original = note.sceneNumber - 1
  if (key(scenes[original]?.sceneHeading?.en) === key(note.sceneHeading)) return original
  return scenes.findIndex((scene) => key(scene.sceneHeading?.en) === key(note.sceneHeading))
}

// Same rule as the backend's isAiMovieSongBeat: the Beat Sheet itself
// says "song" in the beat's title or description.
function isAiMovieSongBeat(beatMeta) {
  return /\bsongs?\b/i.test(`${beatMeta?.title?.en ?? ''} ${beatMeta?.description?.en ?? ''}`)
}

// A song fills real screen time but is only a short paragraph on the page,
// so its own length counts toward the beat's total (the target never moves).
function aiMovieSongMinutes(screenplayBeat) {
  const minutes = screenplayBeat?.song?.durationMinutes
  return typeof minutes === 'number' && minutes > 0 ? minutes : 0
}

// `mismatchNote` lets a screen say which tool actually fixes the gap -- the
// AI Movie screen points to Extend (short) or a scene's Request Changes
// (long) rather than the generic "Request Changes" advice, which there
// would regenerate the whole beat and throw its dialogue away.
function RuntimeSummary({ total, target, t, mismatchNote, label }) {
  if (typeof total !== 'number' || !target) return null
  const isMismatch = Math.abs(total - target) / target > 0.25
  const note = typeof mismatchNote === 'function' ? mismatchNote(total < target) : t.runtimeMismatchNote

  return (
    <p className={isMismatch ? 'feedback-note' : 'runtime-summary'}>
      {(label ?? t.totalRuntimeLabel)(total, target)}
      {isMismatch && (
        <>
          <br />
          {note}
        </>
      )}
    </p>
  )
}

// Movie's screenplay, in the same working layout as AI Movie (the user's
// request): scene list | script page | the selected scene's tools, a
// Light/Dark page, typing straight into a written scene with Submit (the
// AI corrects grammar and language -- action in English, dialogue in the
// scene's own language), "Check full script", and a note when the script
// has changed since Production's breakdown was made. Series and vertical
// dramas show one episode's page at a time, with an episode bar.
function movieSlugline(scene) {
  const place = (scene.location?.en ?? scene.location ?? '').toString().toUpperCase()
  return `${scene.intExt ?? 'INT'}. ${place} - ${scene.timeOfDay === 'NIGHT' ? 'NIGHT' : 'DAY'}`
}

// Production's breakdown is built from the written scenes: when a scene
// changed after the breakdown was made, say so at the top of the
// Script Breakdown.
function MovieBreakdownFreshnessNote({ sceneListId, t }) {
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!sceneListId) return
    fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/breakdown-freshness`)
      .then((response) => response.json())
      .then((data) => setStale(Boolean(data?.stale)))
      .catch(() => {})
  }, [sceneListId])
  return stale ? <p className="feedback-note movie-breakdown-stale-note">{t.movieBreakdownStaleNote}</p> : null
}

// "Speak here": a glowing button on the screenplay screen. The writer talks
// (mostly Odia, sometimes Hindi / English); the recording goes to the AI,
// which writes it into the selected scene as proper screenplay lines — saved
// as a new version, so ↶ Undo takes it back. While listening, the glow
// follows the writer's voice; the browser's live captions show as a preview
// where the browser can do them.
const VOICE_MAX_SECONDS = 180

const VOICE_ORB_POSITION_STORAGE_KEY = 'filmybase.voiceOrbPosition'
const VOICE_ORB_SIZE = 76
const VOICE_ORB_SIZE_PHONE = 60

// The floating, draggable "speak here" orb on the screenplay screen (like
// the pen buddy). Not editing: what you say is written into the selected
// scene and saved as a new version. Editing on the page (`editDraft` given):
// the lines go into your unsaved edit where your cursor is, and you save.
function VoiceWriterButton({ t, sceneListId, episodeIndex, sceneIndex, sceneNumber, blockedNote, editDraft, onAdded, onDraftLines, onSceneActions, onScenesChanged, onSceneListChanged }) {
  const [phase, setPhase] = useState('idle') // idle | listening | understanding | confirm | working
  const [liveText, setLiveText] = useState('')
  const [message, setMessage] = useState(null) // { kind: 'done' | 'error', text }
  const [confirm, setConfirm] = useState(null) // what was heard, waiting for the writer's OK: { transcript, english, editing, translating, edited }
  const [log, setLog] = useState([]) // what the agent is doing / did: [{ id, kind: 'work' | 'ok' | 'error', text }]
  const logId = useRef(0)
  const [buddyOpen, setBuddyOpen] = useState(false) // the Buddy chat (BuddyChat.jsx), opened from the 💬 badge on the orb
  // "Write the scenes that are not written yet" (a background job on the server): followed here, so its progress shows on the badge and in the Buddy
  // even after a reload, and the scenes on screen are reloaded when it finishes
  const [writeJob, setWriteJob] = useState(null)
  const writeJobStatusRef = useRef(null)
  const scenesChangedRef = useRef(onScenesChanged)
  scenesChangedRef.current = onScenesChanged // a ref, so a new function on every render never restarts the polling
  const listChangedRef = useRef(onSceneListChanged)
  listChangedRef.current = onSceneListChanged
  const loadWriteJob = useCallback(async () => {
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/write-jobs/current`)
      if (!response.ok) return null
      const data = await response.json()
      const job = data?.jobId ? data : null
      if (writeJobStatusRef.current === 'running' && job && job.status !== 'running') {
        // new scenes were put into the scene list: the list itself must be read again, not only the written scenes
        if (job.kind === 'add-scenes') {
          try {
            const listResponse = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/content`)
            if (listResponse.ok) await listChangedRef.current?.((await listResponse.json()).sceneList)
          } catch { /* the page shows them after the next reload */ }
        }
        scenesChangedRef.current?.()
      }
      writeJobStatusRef.current = job?.status ?? null
      setWriteJob(job)
      return job
    } catch { return null }
  }, [sceneListId])
  useEffect(() => { loadWriteJob() }, [loadWriteJob])
  useEffect(() => {
    if (writeJob?.status !== 'running') return undefined
    const id = setInterval(loadWriteJob, 4000)
    return () => clearInterval(id)
  }, [writeJob?.status, loadWriteJob])
  // `body` is the job asked for: { scope: 'scenes', scenes } write · { scope: 'rewrite', scenes, feedback } write again · { scope: 'add', count } add scenes
  async function startWriteJob(body) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/write-jobs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, ...(body.scenes ? { scenes: body.scenes.map((x) => ({ episodeIndex: x.episodeIndex, sceneIndex: x.sceneIndex })) } : {}) }),
      })
      const { data, problem } = await readServerAnswer(response)
      if (!response.ok || !data) return { ok: false, text: data?.error || problem || t.genericError }
      writeJobStatusRef.current = data.status
      setWriteJob(data)
      return { ok: true, text: data.alreadyRunning ? 'That was already running — it carries on.' : '' }
    } catch { return { ok: false, text: t.genericError } }
  }
  async function stopWriteJob() {
    if (!writeJob?.jobId) return
    try { await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/write-jobs/${writeJob.jobId}/stop`, { method: 'POST' }) } catch { /* the next refresh shows how it went */ }
    loadWriteJob()
  }
  const lang = t.scriptToolbarLang === 'or' ? 'or' : 'en'
  const V = (en, or) => (lang === 'or' ? or : en)
  const [seconds, setSeconds] = useState(0)
  const buttonRef = useRef(null)
  const sessionRef = useRef(null)
  const [position, setPosition] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(VOICE_ORB_POSITION_STORAGE_KEY) || 'null')
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved
    } catch {
      // per-viewer convenience only
    }
    const size = window.innerWidth < 600 ? VOICE_ORB_SIZE_PHONE : VOICE_ORB_SIZE
    return { x: window.innerWidth - size - (window.innerWidth < 600 ? 16 : 32), y: window.innerHeight - size - (window.innerWidth < 600 ? 120 : 150) }
  })
  const dragRef = useRef(null)
  const draggedRef = useRef(false)
  // Kept on screen even if the window got smaller since it was placed.
  const orbSize = window.innerWidth < 600 ? VOICE_ORB_SIZE_PHONE : VOICE_ORB_SIZE
  const left = Math.min(Math.max(8, position.x), window.innerWidth - orbSize - 8)
  const top = Math.min(Math.max(8, position.y), window.innerHeight - orbSize - 8)

  function handlePointerDown(e) {
    draggedRef.current = false
    dragRef.current = { startX: e.clientX, startY: e.clientY, dx: e.clientX - left, dy: e.clientY - top }
    const move = (event) => {
      const drag = dragRef.current
      if (!drag) return
      if (Math.abs(event.clientX - drag.startX) > 5 || Math.abs(event.clientY - drag.startY) > 5) draggedRef.current = true
      if (draggedRef.current) setPosition({ x: event.clientX - drag.dx, y: event.clientY - drag.dy })
    }
    const up = () => {
      dragRef.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (draggedRef.current) {
        setPosition((current) => {
          try { localStorage.setItem(VOICE_ORB_POSITION_STORAGE_KEY, JSON.stringify(current)) } catch { /* fine */ }
          return current
        })
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  useEffect(() => () => sessionRef.current?.cleanup(), [])

  async function startListening() {
    setMessage(null)
    setLiveText('')
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setMessage({ kind: 'error', text: t.voiceMicBlocked })
      return
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || ''
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks = []
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data)

    // The glow follows the voice: mic level → --voice-level on the button.
    const audioContext = new (window.AudioContext || window.webkitAudioContext)()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 512
    audioContext.createMediaStreamSource(stream).connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    let levelFrame = null
    const updateLevel = () => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128))
      buttonRef.current?.style.setProperty('--voice-level', Math.min(1, peak / 60).toFixed(2))
      levelFrame = requestAnimationFrame(updateLevel)
    }
    updateLevel()

    // Live captions where the browser offers them (a preview only — the AI
    // listens to the actual recording).
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
    let recognition = null
    if (Recognition) {
      try {
        recognition = new Recognition()
        recognition.lang = 'or-IN'
        recognition.interimResults = true
        recognition.continuous = true
        recognition.onresult = (event) => setLiveText(Array.from(event.results).map((r) => r[0].transcript).join(' '))
        recognition.onerror = () => {}
        recognition.start()
      } catch {
        recognition = null
      }
    }

    const startedAt = Date.now()
    const timer = setInterval(() => {
      const elapsed = Math.round((Date.now() - startedAt) / 1000)
      setSeconds(elapsed)
      if (elapsed >= VOICE_MAX_SECONDS) stopListening()
    }, 500)

    const cleanup = () => {
      clearInterval(timer)
      if (levelFrame) cancelAnimationFrame(levelFrame)
      try { recognition?.stop() } catch { /* already stopped */ }
      stream.getTracks().forEach((track) => track.stop())
      audioContext.close().catch(() => {})
      buttonRef.current?.style.setProperty('--voice-level', '0')
    }
    sessionRef.current = { recorder, chunks, cleanup, mimeType: recorder.mimeType || mimeType || 'audio/webm' }
    recorder.start(250)
    setSeconds(0)
    setPhase('listening')
  }

  function stopListening() {
    const session = sessionRef.current
    if (!session || session.recorder.state === 'inactive') return
    session.recorder.onstop = () => {
      session.cleanup()
      sessionRef.current = null
      sendRecording(new Blob(session.chunks, { type: session.mimeType }), session.mimeType)
    }
    session.recorder.stop()
  }

  // What the agent is doing, shown step by step in the panel (never just "working…")
  const report = {
    step: (text) => { const id = ++logId.current; setLog((prev) => [...prev, { id, kind: 'work', text }]); return id },
    done: (id, text, kind = 'ok') => setLog((prev) => prev.map((l) => (l.id === id ? { ...l, kind, text } : l))),
  }

  const toBase64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })

  // Step 1: the recording is only written down and translated — nothing in the screenplay changes until the writer confirms.
  async function sendRecording(blob, mimeType) {
    if (blob.size < 1500) {
      setPhase('idle')
      setMessage({ kind: 'error', text: t.voiceNothingHeard })
      return
    }
    setPhase('understanding')
    setLog([])
    setMessage(null)
    try {
      const audio = await toBase64(blob)
      const response = await fetch(`${BACKEND_URL}/api/voice/understand`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio, mimeType, liveText }),
      })
      const data = await response.json()
      if (!response.ok) {
        setMessage({ kind: 'error', text: data.error || t.genericError })
        setPhase('idle')
      } else {
        setConfirm({ transcript: data.transcript, english: data.english, editing: false, translating: false, edited: false })
        setPhase('confirm')
      }
    } catch {
      setMessage({ kind: 'error', text: t.genericError })
      setPhase('idle')
    }
    setLiveText('')
  }

  // the writer fixed a word: translate the corrected words again
  async function translateAgain() {
    if (!confirm?.transcript.trim()) return
    setConfirm({ ...confirm, translating: true })
    try {
      const response = await fetch(`${BACKEND_URL}/api/voice/understand`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: confirm.transcript }),
      })
      const data = await response.json()
      setConfirm((c) => (c ? { ...c, translating: false, ...(response.ok ? { english: data.english, edited: false } : {}) } : c))
    } catch {
      setConfirm((c) => (c ? { ...c, translating: false } : c))
    }
  }

  // Step 2: the writer said "Yes, do it" — the confirmed words (not the audio) go to the agent, and every step is shown.
  // `given` = words from the Buddy chat's Apply button (already shown to the writer and confirmed there); returns a short result for the chat
  async function runInstruction(given) {
    const text = (typeof given === 'string' ? given : confirm?.transcript)?.trim()
    if (!text) return { ok: false, text: '' }
    if (phase === 'working') return { ok: false, text: V('Another change is still running — wait for it to finish.', 'ଆଉ ଗୋଟେ ବଦଳ ଚାଲିଛି — ସରିବା ଯାଏ ଅପେକ୍ଷା କର।') }
    let outcome = { ok: false, text: t.genericError }
    setConfirm(null)
    setPhase('working')
    setLog([])
    report.done(report.step(''), `${V('You said', 'ତୁ କହିଲୁ')}: “${text}”`, 'ok')
    const understood = report.step(V(`Asking the AI to work on scene ${sceneNumber} …`, `AIକୁ ସିନ୍ ${sceneNumber} ରେ କାମ କରିବାକୁ କହୁଛି …`))
    // Read the editor now (lines typed while the question was open count)
    const draft = editDraft?.()
    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/voice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sceneListId, episodeIndex, sceneIndex, instruction: text,
          ...(draft ? { draftElements: draft.elements, cursorAfter: draft.cursorAfter } : {}),
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        report.done(understood, data.error || t.genericError, 'error')
        outcome = { ok: false, text: data.error || t.genericError }
      } else {
        const c = data.changes ?? {}
        const parts = [c.rewrote ? V('wrote the scene again', 'ସିନ୍ ପୁଣି ଲେଖିଲା') : null, c.added ? V(`added ${c.added} line(s)`, `${c.added}ଟା ଲାଇନ୍ ଯୋଡ଼ିଲା`) : null, c.changed ? V(`changed ${c.changed} line(s)`, `${c.changed}ଟା ଲାଇନ୍ ବଦଳାଇଲା`) : null, c.removed ? V(`removed ${c.removed} line(s)`, `${c.removed}ଟା ଲାଇନ୍ ହଟାଇଲା`) : null].filter(Boolean)
        const sceneActions = data.sceneActions ?? []
        report.done(understood, parts.length
          ? `${V('Understood. In the scene it', 'ବୁଝିଲି। ସିନ୍‌ରେ ସେ')} ${parts.join(', ')}.`
          : `${V('Understood.', 'ବୁଝିଲି।')}${data.note ? ` ${data.note}` : ''}`, 'ok')
        if (data.draft) {
          if (parts.length) { onDraftLines(data); report.done(report.step(''), V('Put into your open edit — press "Save my changes" to keep it.', 'ତୋ ଖୋଲା ଏଡିଟ୍‌ରେ ଯୋଡ଼ିଲି — ରଖିବାକୁ "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।'), 'ok') }
        } else if (data.scene) {
          onAdded(data.scene)
          report.done(report.step(''), V('Saved as a new version of the scene — ↶ Undo takes it back.', 'ସିନ୍‌ର ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ ହେଲା — ↶ Undo ଦେଲେ ଫେରିଯିବ।'), 'ok')
        }
        if (parts.length && data.note) report.done(report.step(''), data.note, 'ok')
        if (sceneActions.length) await onSceneActions?.(sceneActions, report, V)
        report.done(report.step(''), V('Done.', 'ହେଇଗଲା।'), 'ok')
        outcome = {
          ok: true,
          text: `${parts.length ? `${V('Done — in the scene it', 'ହେଲା — ସିନ୍‌ରେ ସେ')} ${parts.join(', ')}.` : V('Done.', 'ହେଇଗଲା।')} ${data.draft ? V('It is in your open edit — press "Save my changes" to keep it.', 'ତୋ ଖୋଲା ଏଡିଟ୍‌ରେ ଅଛି — ରଖିବାକୁ "ମୋ ଚେଞ୍ଜ ସେଭ୍ କର" ଦବା।') : data.scene ? V('Saved as a new version — ↶ Undo takes it back.', 'ନୂଆ ଭର୍ସନ୍ ଭାବେ ସେଭ୍ ହେଲା — ↶ Undo ଦେଲେ ଫେରିଯିବ।') : ''}`.trim(),
        }
      }
    } catch {
      report.done(understood, t.genericError, 'error')
    }
    setPhase('idle')
    return outcome
  }

  function cancelConfirm() {
    setConfirm(null)
    setPhase('idle')
  }

  const blocked = Boolean(blockedNote) && phase === 'idle'
  const isEditing = Boolean(editDraft)
  const bubbleBelow = top < window.innerHeight / 2
  const bubbleStyle = {
    right: Math.max(8, window.innerWidth - left - orbSize),
    ...(bubbleBelow ? { top: top + orbSize + 12 } : { bottom: window.innerHeight - top + 12 }),
  }
  const target = isEditing ? t.voiceTargetCursor(sceneNumber) : t.voiceTargetScene(sceneNumber)
  // On <body>, so no panel's effects can pull it out of its floating spot.
  return createPortal(
    <>
      {(phase === 'understanding' || phase === 'confirm' || phase === 'working' || log.length > 0) ? (
        <div className="voice-writer-panel" style={bubbleStyle} role="dialog" aria-label={V('Voice assistant', 'ଭଏସ୍ ଏସିଷ୍ଟାଣ୍ଟ')}>
          {phase === 'idle' && <button type="button" className="voice-writer-bubble-close" onClick={() => setLog([])} aria-label={t.closeLabel}>×</button>}
          {phase === 'understanding' && <p className="voice-panel-working">⏳ {V('Listening to your recording and writing down exactly what you said …', 'ତୋ ରେକର୍ଡିଂ ଶୁଣି ଯାହା କହିଲୁ ଠିକ୍ ସେୟା ଲେଖୁଛି …')}</p>}
          {phase === 'confirm' && confirm && (
            <div className="voice-panel-confirm">
              <p className="voice-panel-title">{V('I heard this — is it right?', 'ମୁଁ ଏହା ଶୁଣିଲି — ଠିକ୍ ଅଛି?')}</p>
              <p className="voice-panel-label">{V('Your words', 'ତୋ କଥା')}</p>
              {confirm.editing
                ? <textarea className="voice-panel-text" rows={4} value={confirm.transcript} onChange={(e) => setConfirm({ ...confirm, transcript: e.target.value, edited: true })} />
                : <blockquote className="voice-panel-quote">{confirm.transcript}</blockquote>}
              <p className="voice-panel-label">{V('In English (translated exactly)', 'ଇଂରାଜୀରେ (ଠିକ୍ ଅନୁବାଦ)')}</p>
              <blockquote className="voice-panel-quote is-english">{confirm.translating ? '…' : confirm.english || '—'}{confirm.edited && !confirm.translating ? ` (${V('words changed — translate again', 'କଥା ବଦଳିଛି — ପୁଣି ଅନୁବାଦ କର')})` : ''}</blockquote>
              <div className="voice-panel-actions">
                <button type="button" className="choose-button" onClick={runInstruction} disabled={!confirm.transcript.trim() || confirm.translating}>{V('✓ Yes, do it', '✓ ହଁ, କର')}</button>
                <button type="button" className="cancel-button" onClick={() => setConfirm({ ...confirm, editing: !confirm.editing })}>{confirm.editing ? V('Done editing', 'ଏଡିଟ୍ ଶେଷ') : V('✏ Fix the words', '✏ କଥା ସୁଧାର')}</button>
                {confirm.edited && <button type="button" className="cancel-button" onClick={translateAgain} disabled={confirm.translating}>{V('🌐 Translate again', '🌐 ପୁଣି ଅନୁବାଦ')}</button>}
                <button type="button" className="cancel-button" onClick={() => { cancelConfirm(); startListening() }}>{V('🎙 Speak again', '🎙 ପୁଣି କହ')}</button>
                <button type="button" className="cancel-button" onClick={cancelConfirm}>{V('Cancel', 'ବାତିଲ୍')}</button>
              </div>
            </div>
          )}
          {log.length > 0 && (
            <ul className="voice-panel-log" aria-live="polite">
              {log.map((l) => <li key={l.id} className={`is-${l.kind}`}><span aria-hidden="true">{l.kind === 'ok' ? '✓' : l.kind === 'error' ? '⚠' : '⏳'}</span> {l.text}</li>)}
            </ul>
          )}
        </div>
      ) : (phase !== 'idle' || message || blocked || isEditing) && (
        <div className={`voice-writer-bubble${message?.kind === 'error' ? ' is-error' : ''}${phase === 'idle' && !message && !blocked && isEditing ? ' is-hint' : ''}`} style={bubbleStyle}>
          {phase === 'listening' && <p>{liveText || t.voiceListeningHint}</p>}
          {phase === 'idle' && message && (
            <>
              <p>{message.text}</p>
              <button type="button" className="voice-writer-bubble-close" onClick={() => setMessage(null)} aria-label={t.closeLabel}>×</button>
            </>
          )}
          {phase === 'idle' && !message && blocked && <p>{blockedNote}</p>}
          {phase === 'idle' && !message && !blocked && isEditing && (
            <p><strong>{t.voiceButtonLabel}</strong> — {target}</p>
          )}
        </div>
      )}
      <button
        ref={buttonRef}
        type="button"
        className={`voice-writer-button is-${phase}${isEditing ? ' is-editing' : ''}`}
        style={{ left, top }}
        onPointerDown={handlePointerDown}
        onClick={() => {
          if (draggedRef.current) return
          if ((phase === 'idle' || phase === 'confirm') && !blocked) { if (phase === 'confirm') cancelConfirm(); startListening() }
          else if (phase === 'listening') stopListening()
        }}
        aria-disabled={phase === 'understanding' || phase === 'working' || phase === 'confirm' || blocked}
        aria-label={phase === 'listening' ? t.voiceStopLabel : `${t.voiceButtonLabel} — ${target}`}
        title={phase === 'idle' ? `${t.voiceButtonLabel} · ${t.voiceButtonHint} · ${target} · ${t.voiceDragHint}` : undefined}
      >
        <span className="voice-writer-orb" aria-hidden="true">
          <span className="voice-writer-mic">{phase === 'listening' ? '■' : '🎙'}</span>
        </span>
        <span className="voice-writer-caption">
          {phase === 'idle' && t.voiceButtonLabel}
          {phase === 'listening' && `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
          {(phase === 'understanding' || phase === 'working') && t.voiceThinkingLabel}
          {phase === 'confirm' && V('Confirm', 'ନିଶ୍ଚିତ କର')}
        </span>
      </button>
      {/* the Buddy: a chat friend that remembers the conversation and knows the app and this scene */}
      <button type="button" className="buddy-badge" style={{ left: left + orbSize - 16, top: Math.max(4, top - 12) }} onClick={() => setBuddyOpen((open) => !open)}
        aria-label={V('Chat with the Buddy', 'ବଡ଼ି ସହ କଥା ହୁଅ')} title={writeJob?.status === 'running' ? `${writeJob.step} (${writeJob.done}/${writeJob.total})` : V('Chat with the Buddy', 'ବଡ଼ି ସହ କଥା ହୁଅ')}>{writeJob?.status === 'running' ? `✍ ${writeJob.done}/${writeJob.total}` : '💬'}</button>
      {buddyOpen && (
        <BuddyChat
          backendUrl={BACKEND_URL} sceneListId={sceneListId} episodeIndex={episodeIndex} sceneIndex={sceneIndex} sceneNumber={sceneNumber}
          lang={lang} onClose={() => setBuddyOpen(false)} onApplyEdit={runInstruction} busy={phase !== 'idle'} writeJob={writeJob} onStartWrite={startWriteJob} onStopWrite={stopWriteJob} onRefreshWrite={loadWriteJob}
          renderMic={(onResult) => <MicButton t={t} onResult={onResult} className="buddy-mic" title={V('Speak', 'କୁହ')} listeningTitle={V('Stop', 'ବନ୍ଦ କର')} />}
        />
      )}
    </>,
    document.body,
  )
}

// "🌐 Change language": rewrites the written scene(s) — dialogue and/or
// action lines — into Odia, Hindi or English. Runs on the server in the
// background; this polls the progress, then reloads the scenes.
function LanguageChanger({ t, sceneListId, episodeIndex, sceneIndex, sceneNumber, isSeries, draft, blockedNote, onDone }) {
  const [form, setForm] = useState(null) // { dialogue, action, scope }
  const [job, setJob] = useState(null) // { id, done, total, changed, failed, status }
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const pollRef = useRef(null)

  useEffect(() => () => clearTimeout(pollRef.current), [])

  function open() {
    const dialogue = draft?.dialogueLanguage ?? 'or'
    setForm({ dialogue, action: draft?.actionLanguage ?? dialogue, scope: 'scene' })
    setError(null)
    setResult(null)
  }

  function poll(id) {
    pollRef.current = setTimeout(async () => {
      try {
        const response = await fetch(`${BACKEND_URL}/api/language-jobs/${id}`)
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        setJob(data)
        if (data.status === 'running') {
          poll(id)
        } else {
          setJob(null)
          setResult(data)
          onDone()
        }
      } catch {
        setJob(null)
        setError(t.genericError)
        onDone()
      }
    }, 2500)
  }

  async function start() {
    const scopeLabel = form.scope === 'scene' ? t.languageScopeScene(sceneNumber) : form.scope === 'episode' ? t.languageScopeEpisode : t.languageScopeAll
    if (form.scope !== 'scene' && !window.confirm(t.languageChangeConfirm(scopeLabel, t.languageNames[form.dialogue], t.languageNames[form.action]))) return
    setError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/convert-language`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: form.scope, episodeIndex, sceneIndex, dialogueLanguage: form.dialogue, actionLanguage: form.action }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || t.genericError)
        return
      }
      setForm(null)
      setJob({ id: data.jobId, done: 0, total: data.total, status: 'running' })
      poll(data.jobId)
    } catch {
      setError(t.genericError)
    }
  }

  const languageOptions = ['or', 'hi', 'en'].map((code) => <option key={code} value={code}>{t.languageNames[code]}</option>)
  return (
    <div className="language-changer">
      {job ? (
        <div className="language-changer-progress">
          <p>{t.languageChangeRunning(job.done, job.total)}</p>
          <div className="script-check-progress" aria-hidden="true">
            <span style={{ width: `${job.total ? Math.max(5, Math.round((job.done / job.total) * 100)) : 5}%` }} />
          </div>
        </div>
      ) : form ? (
        <div className="language-changer-form">
          <p className="script-panel-title">{t.languageChangeTitle}</p>
          <label>
            {t.languageDialogueLabel}
            <select value={form.dialogue} onChange={(e) => setForm({ ...form, dialogue: e.target.value })}>{languageOptions}</select>
          </label>
          <label>
            {t.languageActionLabel}
            <select value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value })}>{languageOptions}</select>
          </label>
          <label>
            {t.languageScopeLabel}
            <select value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
              <option value="scene">{t.languageScopeScene(sceneNumber)}</option>
              {isSeries && <option value="episode">{t.languageScopeEpisode}</option>}
              <option value="all">{t.languageScopeAll}</option>
            </select>
          </label>
          <p className="script-tools-editing-note">{t.languageChangeNote}</p>
          <div className="script-scene-form-actions">
            <button type="button" className="choose-button" onClick={start} disabled={Boolean(blockedNote)}>{t.languageChangeStartButton}</button>
            <button type="button" className="cancel-button" onClick={() => setForm(null)}>{t.cancel}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="cancel-button language-changer-open" onClick={open} disabled={Boolean(blockedNote)} title={blockedNote ?? undefined}>
          {t.languageChangeButton}
        </button>
      )}
      {blockedNote && !job && <p className="script-tools-editing-note">{blockedNote}</p>}
      {error && <p className="error-text">{error}</p>}
      {result && (
        <p className="script-tools-editing-note">
          {result.failed > 0 ? t.languageChangeDoneWithFailures(result.changed, result.failed) : t.languageChangeDone(result.changed)}
        </p>
      )}
    </div>
  )
}

// colour tags on scenes (the admin marks, the writer sees; see sceneTags.js)
const SCENE_TAG_COLORS = { change: '#e5484d', check: '#f5b800', new: '#3b82f6', done: '#2ea043' }
const SCENE_TAG_TASKS = ['change', 'check', 'new'] // still to work on (green = done)
const tagsToMap = (list) => Object.fromEntries((list ?? []).map(([e, s, tag, note, by, doneBy]) => [`${e ?? 'film'}-${s}`, { tag, note, by, doneBy }]))

function MovieScreenplayWorkspace({
  sceneList, episodes, t, language, screenplay, scriptTheme, onChangeScriptTheme, onSceneSaved, onReloadScenes, onSceneListChanged: onSceneListChangedFromParent, deckId, onDeckChanged, projectCharacterNames, resume, onProgress, onEpisodeChange,
}) {
  const groups = sceneList.episodeScenes
    ? sceneList.episodeScenes.map((episodeScene, index) => ({
        episodeIndex: index,
        title: episodes?.[index]?.title?.[language] ?? episodes?.[index]?.title?.en ?? '',
        scenes: episodeScene.scenes ?? [],
        total: episodeScene.totalEstimatedMinutes,
        target: episodeScene.targetMinutes,
      }))
    : [{ episodeIndex: null, title: '', scenes: sceneList.scenes ?? [], total: sceneList.totalEstimatedMinutes, target: sceneList.targetMinutes }]
  const [groupIndex, setGroupIndex] = useState(0)
  // the page below the script (Review changes, Send to Production) depends on which episode is open
  useEffect(() => { onEpisodeChange?.({ index: groupIndex, count: groups.length }) }, [onEpisodeChange, groupIndex, groups.length])
  const [turn, setTurn] = useState('open')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [editing, setEditing] = useState(null)
  // Edit mode: the whole screenplay area fills the screen (the left menu is covered); leaving it brings everything back.
  const [editMode, setEditMode] = useState(false)
  const [renaming, setRenaming] = useState(null) // { index, text } while an episode name is being typed
  const [renameError, setRenameError] = useState(null)
  // the page itself can be made bigger or smaller (not the whole browser)
  const [scriptZoom, setScriptZoom] = useState(() => { try { const v = Number(localStorage.getItem('filmybase.scriptZoom')); return v >= 0.5 && v <= 2.5 ? v : 1 } catch { return 1 } })
  const changeScriptZoom = (next) => { const v = Math.max(0.5, Math.min(2.5, Math.round(next * 100) / 100)); setScriptZoom(v); try { localStorage.setItem('filmybase.scriptZoom', String(v)) } catch { /* private window */ } }
  const editorRef = useRef(null)
  // Screenplay writer: reopen at the episode and scene he stopped at, and keep saving where he is
  const [resumeReady, setResumeReady] = useState(false)
  const latestProgress = useRef(null)
  useEffect(() => {
    if (!onProgress || resume === undefined || resumeReady || groups.length === 0) return
    if (resume) {
      const gi = Math.min(Math.max(0, resume.groupIndex ?? 0), groups.length - 1)
      const si = Math.min(Math.max(0, resume.sceneIndex ?? 0), Math.max(0, (groups[gi]?.scenes?.length ?? 1) - 1))
      setGroupIndex(gi)
      // changing the episode resets the selected scene to the first one (another effect): choose the scene again a moment later
      setTimeout(() => setSelectedIndex(si), 60)
      if (resume.editMode) setEditMode(true)
      setTimeout(() => document.getElementById(`movie-script-scene-${si}`)?.scrollIntoView({ block: 'start' }), 600)
    }
    setResumeReady(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onProgress, resume, resumeReady, groups.length])
  useEffect(() => {
    if (!onProgress || !resumeReady) return undefined
    latestProgress.current = { stage: 'screenplay', groupIndex, sceneIndex: selectedIndex, editMode }
    const timer = setTimeout(() => onProgress(latestProgress.current), 1200)
    return () => clearTimeout(timer)
  }, [onProgress, resumeReady, groupIndex, selectedIndex, editMode])
  // closing the tab: save at once, do not wait for the pause
  useEffect(() => {
    if (!onProgress) return undefined
    const flush = () => { if (latestProgress.current) onProgress(latestProgress.current) }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [onProgress])
  const [activeLineType, setActiveLineType] = useState('action')
  const [agentDelete, setAgentDelete] = useState(null) // scene index the voice agent wants to delete, waiting for the writer's click
  const [ctxMenu, setCtxMenu] = useState(null) // the scene's right-click menu: { x, y, index }
  const [drag, setDrag] = useState(null) // while a scene is dragged in the list: { from, over, after }
  const [headingForm, setHeadingForm] = useState(null) // { index, intExt, location, timeOfDay }
  const [multiForm, setMultiForm] = useState(null) // "Add multiple scenes": { text, where }
  const [namesOpen, setNamesOpen] = useState(false) // "Names & places": make same places / same people one
  const [renameForm, setRenameForm] = useState(null) // "Rename a character everywhere": { from, to, found, done }
  const [importForm, setImportForm] = useState(null) // "Import episodes from a Word file": { file, preview, picked, busy, done, lastImport }
  const [multiProgress, setMultiProgress] = useState(null) // { step: 'planning' | 'writing', index, total }
  useEffect(() => {
    if (!ctxMenu) return undefined
    const close = () => setCtxMenu(null)
    const onKey = (event) => { if (event.key === 'Escape') close() }
    // (not on scroll: the page often scrolls by itself — to the scene just chosen — and that must not close the menu)
    window.addEventListener('click', close)
    window.addEventListener('resize', close)
    document.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('click', close); window.removeEventListener('resize', close); document.removeEventListener('keydown', onKey) }
  }, [ctxMenu])
  useEffect(() => {
    if (!editMode) return undefined
    const onKey = (event) => { if (event.key === 'Escape') setEditMode(false) }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('is-script-edit-mode')
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('is-script-edit-mode') }
  }, [editMode])
  async function saveEpisodeName() {
    if (!renaming || !deckId) return
    setRenameError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/pitch-deck/${deckId}/episode-title`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ episodeIndex: renaming.index, title: renaming.text, language }),
      })
      const data = await response.json()
      if (!response.ok) { setRenameError(data.error || t.genericError); return }
      onDeckChanged?.(data)
      setRenaming(null)
    } catch { setRenameError(t.genericError) }
  }
  const [bgSaving, setBgSaving] = useState({}) // scene key -> true while the AI check of that scene runs in the background
  const [bgFailed, setBgFailed] = useState({}) // scene key -> true when its AI check failed (the words stay as a draft)
  // Live sync with the other person on this project (see the effect below): conflicts to resolve, who else is editing what
  const syncRef = useRef({ hash: null, busy: false, tick: null, mineUntil: {} })
  const [conflicts, setConflicts] = useState({}) // scene key -> { their, by, mine } : someone else saved the scene while it was open / being saved here
  const [editors, setEditors] = useState([]) // [{ label, key }] the others who are editing right now
  const [tags, setTags] = useState({}) // scene key -> { tag, note, by, doneBy }: the admin's colour tags
  const [onlyTasks, setOnlyTasks] = useState(false) // show only the scenes that still need work
  const [tagNote, setTagNote] = useState('') // the admin's note box in the scene panel
  const [toolsOpen, setToolsOpen] = useState(false) // phone only: the scene tools panel, opened as a sheet from the scene's "Tools" button
  const [tagOpenKey, setTagOpenKey] = useState(null) // phone only: the scene whose tag buttons are open right under its heading
  // a change made from this screen is already on it; the next check only has to learn the new "list hash"
  const onSceneListChanged = (content) => { syncRef.current.hash = null; setTimeout(() => syncRef.current.tick?.(), 400); return onSceneListChangedFromParent?.(content) }
  const [saveAll, setSaveAll] = useState(null) // { done, total } while "Save all changes" is working
  const [editError, setEditError] = useState(null)
  const [editFixes, setEditFixes] = useState(null)
  const [check, setCheck] = useState(null)
  const [checkError, setCheckError] = useState(null)
  const [showReport, setShowReport] = useState(false)
  const [breakdownStale, setBreakdownStale] = useState(false)
  // The "add a scene" form ({ position, intExt, location, timeOfDay, oneLiner, estimatedMinutes }) or null.
  const [sceneForm, setSceneForm] = useState(null)
  const [isChangingScenes, setIsChangingScenes] = useState(false)
  const [sceneChangeError, setSceneChangeError] = useState(null)
  const [scenesMoved, setScenesMoved] = useState(false)

  const group = groups[Math.min(groupIndex, groups.length - 1)] ?? groups[0]
  const scenes = group.scenes
  const sceneIndex = Math.min(selectedIndex, Math.max(scenes.length - 1, 0))
  const scene = scenes[sceneIndex]
  const keyOf = (index) => screenplayKey(group.episodeIndex, index)
  const draftOf = (index) => screenplay?.scenesByKey?.[keyOf(index)]
  const numberOf = (s, index) => (s?.sceneNumber ? cleanSceneNumber(s.sceneNumber) : index + 1)
  const selectedKey = keyOf(sceneIndex)
  const draft = draftOf(sceneIndex)
  const allDrafts = Object.values(screenplay?.scenesByKey ?? {}).filter((d) => Array.isArray(d?.elements) && d.elements.length > 0)
  const isAiWriting =
    Boolean(screenplay?.generatingKey) || Boolean(screenplay?.submittingFeedbackKey)

  async function refreshBreakdownFreshness() {
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/breakdown-freshness`)
      const data = await response.json()
      setBreakdownStale(Boolean(data?.stale))
    } catch {
      // Only a hint -- a missed check just shows no note.
    }
  }

  async function pollCheck() {
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/script-check`)
      const data = await response.json()
      setCheck(data)
      if (data?.status === 'running') {
        setTimeout(pollCheck, 4000)
      } else if (data?.status === 'done') {
        onReloadScenes?.()
        refreshBreakdownFreshness()
      }
    } catch {
      setTimeout(pollCheck, 8000)
    }
  }

  useEffect(() => {
    refreshBreakdownFreshness()
    pollCheck()
    // Only when a different scene list is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneList.id])

  useEffect(() => {
    setSelectedIndex(0)
    setEditing(null)
  }, [groupIndex])

  // A newer version of the scene being edited arrived (e.g. an AI rewrite):
  // close the editor so the new version shows and the editor's older copy
  // can't be saved over it.
  const editingDraftId = editing ? screenplay?.scenesByKey?.[editing.key]?.id : null
  useEffect(() => {
    if (editing && editingDraftId && editingDraftId !== editing.draftId) setEditing(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingDraftId])

  useEffect(() => { if (editing) setToolsOpen(false) }, [Boolean(editing)])
  function selectScene(index, scrollToIt) {
    setSelectedIndex(index)
    if (scrollToIt) document.getElementById(`movie-script-scene-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function startEditing(index, focusElement = null) {
    const d = draftOf(index)
    if (!d) return
    if (bgSaving[keyOf(index)]) { setSelectedIndex(index); setEditError(t.bgSavingBusy); return }
    setEditing({
      key: keyOf(index),
      draftId: d.id,
      version: Date.now(),
      focusAt: { el: Number.isInteger(focusElement) ? focusElement : null, end: true },
      dirty: false,
      elements: d.elements.map((e) => ({
        type: e.type === 'flashback' ? 'flashback' : e.type,
        character: e.character ?? '',
        characterModifier: e.characterModifier ?? 'none',
        parenthetical: screenplayText(e.parenthetical, language),
        text: screenplayText(e.text, language),
      })),
    })
    setEditError(null)
    setEditFixes(null)
    setSelectedIndex(index)
  }

  // The words in an open edit, as the server wants them
  const elementsForSave = (elements) => cleanForSave(elements)
  const editableElementsOf = (d) => d.elements.map((e) => ({
    type: e.type === 'flashback' ? 'flashback' : e.type,
    character: e.character ?? '',
    characterModifier: e.characterModifier ?? 'none',
    parenthetical: screenplayText(e.parenthetical, language),
    text: screenplayText(e.text, language),
  }))

  // a draft that replaces an earlier draft is not a new version: keep the Undo count as it was
  const keepUndoCount = (key, scene) => {
    const before = screenplay?.scenesByKey?.[key]
    return before?.draft === true ? { ...scene, undoSteps: before.undoSteps ?? 0, redoSteps: before.redoSteps ?? 0 } : scene
  }

  // Leaving a scene (another scene, another episode, a scene-list change): what was typed is saved at once as a DRAFT — no AI, no waiting.
  // Resolves true when there is nothing left unsaved.
  async function flushEdit() {
    const open = editing
    if (!open) return true
    if (!open.dirty) { setEditing(null); return true }
    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${open.draftId}/draft`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements: elementsForSave(open.elements) }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && data.latest) {
        // someone else saved this scene meanwhile: the words are kept in a banner to choose from, and leaving goes on
        setConflicts((prev) => ({ ...prev, [open.key]: { their: data.latest, by: data.by, mine: open.elements } }))
        setEditing(null)
        return true
      }
      if (!response.ok) { setEditError(response.status === 400 ? null : (data.error || t.draftSaveFailed)); if (response.status !== 400) return false; setEditing(null); return true }
      syncRef.current.mineUntil[open.key] = Date.now() + 6000
      onSceneSaved?.(open.key, keepUndoCount(open.key, data.scene))
      setEditing(null)
      return true
    } catch {
      setEditError(t.draftSaveFailed)
      return false
    }
  }

  // "Save my changes": the editor closes at once; the AI spelling / grammar / language check runs in the background.
  async function saveSceneInBackground(key, draftId, elements) {
    syncRef.current.mineUntil[key] = Date.now() + 60000
    setBgSaving((prev) => ({ ...prev, [key]: true }))
    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${draftId}/edit`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements: elementsForSave(elements) }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && data.latest) {
        setConflicts((prev) => ({ ...prev, [key]: { their: data.latest, by: data.by, mine: elements } }))
        return false
      }
      if (!response.ok) throw new Error(data.error || 'failed')
      syncRef.current.mineUntil[key] = Date.now() + 6000
      onSceneSaved?.(key, data.scene)
      setEditFixes({ key, fixes: data.fixes ?? [] })
      refreshBreakdownFreshness()
      return true
    } catch {
      setBgFailed((prev) => ({ ...prev, [key]: true }))
      // the words must not be lost: keep them as a draft
      try {
        const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${draftId}/draft`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements: elementsForSave(elements) }),
        })
        if (response.ok) onSceneSaved?.(key, keepUndoCount(key, (await response.json()).scene))
      } catch { /* the draft from leaving the scene is already there */ }
      return false
    } finally {
      setBgSaving((prev) => { const next = { ...prev }; delete next[key]; return next })
    }
  }

  // ---- Live sync: every 20 seconds (and when the tab comes back) ask the server "did anything change?" --------------------------------
  // The other person's new scene versions replace the ones on this screen without a reload; if the scene being edited HERE was changed
  // there, nothing is overwritten — a banner asks. A new / removed / moved scene or an import swaps the scene list in (the open edit is
  // saved as a draft first). The same answer says who else is editing which scene.
  const live = useRef({})
  live.current = { editing, scenesByKey: screenplay?.scenesByKey, sceneList, flushEdit, bgSaving }
  const syncOn = Boolean(screenplay)
  useEffect(() => {
    if (!syncOn) return undefined
    const state = syncRef.current
    state.hash = null
    let stopped = false
    async function tick() {
      if (stopped || document.hidden || state.busy) return
      state.busy = true
      try {
        const now = live.current
        const query = new URLSearchParams()
        if (state.hash) query.set('known', state.hash)
        if (now.editing?.key) query.set('editing', now.editing.key)
        const response = await fetch(`${BACKEND_URL}/api/scene-lists/${now.sceneList.id}/sync?${query}`)
        if (!response.ok || stopped) return
        const data = await response.json()
        const previousHash = state.hash
        state.hash = data.hash
        setEditors(data.editors ?? [])
        setTags(tagsToMap(data.tags))
        if (previousHash && data.sceneList) {
          if (live.current.editing?.dirty) await live.current.flushEdit()
          await onSceneListChangedFromParent?.(data.sceneList)
          return
        }
        const local = live.current.scenesByKey ?? {}
        const changed = (data.scenes ?? []).filter(([e, s, id]) => {
          const key = `${e ?? 'film'}-${s}`
          return local[key] && local[key].id !== id && !(state.mineUntil[key] > Date.now()) && !live.current.bgSaving[key]
        })
        if (changed.length === 0) return
        const all = await (await fetch(`${BACKEND_URL}/api/screenplay/scenes?sceneListId=${now.sceneList.id}`)).json()
        for (const [e, s, , by] of changed) {
          const key = `${e ?? 'film'}-${s}`
          const scene = all.find((x) => x.episodeIndex === e && x.sceneIndex === s)
          if (!scene || state.mineUntil[key] > Date.now()) continue
          if (live.current.editing?.key === key) setConflicts((prev) => ({ ...prev, [key]: { their: scene, by, mine: null } }))
          else onSceneSaved?.(key, scene)
        }
      } catch { /* a missed check just waits for the next one */ } finally {
        state.busy = false
      }
    }
    state.tick = tick
    tick()
    const timer = setInterval(tick, 20000)
    const onVisible = () => { if (!document.hidden) tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); state.tick = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncOn, sceneList.id])
  // starting or stopping an edit tells the other screen at once (who is editing what)
  useEffect(() => { syncRef.current.tick?.() }, [editing?.key])

  const conflictLabel = (key) => {
    const [ep, si] = key.split('-')
    const list = ep === 'film' ? (sceneList.scenes ?? []) : (sceneList.episodeScenes?.[Number(ep)]?.scenes ?? [])
    const number = list[Number(si)]?.sceneNumber ?? Number(si) + 1
    return ep === 'film' ? `scene ${number}` : `Episode ${Number(ep) + 1}, scene ${cleanSceneNumber(number)}`
  }
  function dropConflict(key) { setConflicts((prev) => { const next = { ...prev }; delete next[key]; return next }) }
  function takeTheirs(key) {
    const c = conflicts[key]
    if (!c) return
    onSceneSaved?.(key, c.their)
    if (editing?.key === key) setEditing(null)
    dropConflict(key)
  }
  async function keepMine(key) {
    const c = conflicts[key]
    if (!c) return
    if (editing?.key === key) {
      // the open editor stays as it is, now standing on their version (so saving puts my words on top, by choice)
      onSceneSaved?.(key, c.their)
      setEditing((prev) => prev && { ...prev, draftId: c.their.id, dirty: true })
      dropConflict(key)
      return
    }
    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${c.their.id}/draft`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements: elementsForSave(c.mine ?? []) }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.status === 409 && data.latest) { setConflicts((prev) => ({ ...prev, [key]: { ...c, their: data.latest, by: data.by } })); return }
      if (response.ok) { syncRef.current.mineUntil[key] = Date.now() + 6000; onSceneSaved?.(key, data.scene); dropConflict(key) }
    } catch { /* the banner stays so it can be tried again */ }
  }

  // ---- colour tags ----------------------------------------------------------------------------------------------------------------
  const tagOf = (index) => tags[keyOf(index)]
  const isTask = (index) => SCENE_TAG_TASKS.includes(tagOf(index)?.tag)
  async function setSceneTag(index, tag, note) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/scene-tag`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ episodeIndex: group.episodeIndex, sceneIndex: index, tag, note: note ?? '' }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.ok) setTags(tagsToMap(data.tags))
      else setSceneChangeError(data.error || t.genericError)
    } catch { setSceneChangeError(t.genericError) }
  }
  const taskIndexes = scenes.map((_, i) => i).filter(isTask)
  const tagCounts = Object.fromEntries(Object.keys(SCENE_TAG_COLORS).map((tg) => [tg, scenes.filter((_, i) => tagOf(i)?.tag === tg).length]))
  function goToNextTask() {
    if (taskIndexes.length === 0) { setSceneChangeError(t.tagNoneLeft); return }
    selectScene(taskIndexes.find((i) => i > sceneIndex) ?? taskIndexes[0], true)
  }
  useEffect(() => { setTagNote(tags[selectedKey]?.note ?? '') }, [selectedKey, tags[selectedKey]?.note])
  // the admin's tag buttons + note for one scene. On a big screen they sit in the tools panel beside the page; on a phone that panel falls far
  // below the whole script, so there the same buttons open right under the scene heading (renderMobileTag).
  function renderTagControls(index, extraClass = '') {
    return (
      <div className={`scene-tag-panel${extraClass}`} onClick={(event) => event.stopPropagation()}>
        <p className="script-panel-title">{t.sceneTagPanelTitle}</p>
        <div className="scene-tag-choices">
          {Object.keys(SCENE_TAG_COLORS).map((tg) => (
            <button key={tg} type="button" className={`scene-tag-choice${tagOf(index)?.tag === tg ? ' is-active' : ''}`} style={{ '--tag-color': SCENE_TAG_COLORS[tg] }}
              onClick={() => setSceneTag(index, tg, tagNote)}>
              {t.sceneTagLabels[tg]}
            </button>
          ))}
        </div>
        <input className="scene-tag-note" type="text" maxLength={500} value={tagNote} placeholder={t.sceneTagNotePlaceholder}
          onChange={(event) => setTagNote(event.target.value)}
          onBlur={() => { const cur = tagOf(index); if (cur && tagNote !== cur.note) setSceneTag(index, cur.tag, tagNote) }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        {tagOf(index) && <button type="button" className="cancel-button" onClick={() => setSceneTag(index, null)}>{t.sceneTagClear}</button>}
      </div>
    )
  }
  // phone only (the button is hidden by CSS on bigger screens): "🏷 Tag" under the scene heading opens the tag buttons on the scene itself
  function renderMobileTag(index) {
    const key = keyOf(index)
    const open = !onProgress && tagOpenKey === key
    return (
      <div className="scene-tag-mobile" onClick={(event) => event.stopPropagation()}>
        <div className="scene-mobile-buttons">
          {!onProgress && (
            <button type="button" className={`scene-tag-open${open ? ' is-open' : ''}`} aria-expanded={open}
              onClick={() => { selectScene(index, false); setTagOpenKey(open ? null : key) }}>
              🏷 {t.sceneTagOpen}{tagOf(index) ? ` · ${t.sceneTagLabels[tagOf(index).tag]}` : ''}
            </button>
          )}
          {draftOf(index) && (
            <button type="button" className="scene-tag-open" onClick={() => { selectScene(index, false); setToolsOpen(true) }}>⋯ {t.sceneToolsOpen}</button>
          )}
        </div>
        {open && renderTagControls(index, ' is-inline')}
      </div>
    )
  }

  // the tag's box under a scene heading: what is asked, the note, who asked — and for the writer a button to say "done"
  function renderTagBox(index) {
    const tg = tagOf(index)
    if (!tg) return null
    const color = SCENE_TAG_COLORS[tg.tag]
    return (
      <div className="scene-tag-box" style={{ borderColor: color, background: `${color}26` }} onClick={(event) => event.stopPropagation()}>
        <strong style={{ color }}>● {t.sceneTagLabels[tg.tag]}</strong>
        {tg.note ? <span> — {tg.note}</span> : null}
        <span className="scene-tag-by"> · {tg.by}{tg.doneBy ? ` · ${t.sceneTagDoneBy(tg.doneBy)}` : ''}</span>
        {onProgress && SCENE_TAG_TASKS.includes(tg.tag) && (
          <button type="button" className="choose-button scene-tag-done-button" onClick={() => setSceneTag(index, 'done')}>✔ {t.sceneTagMarkDone}</button>
        )}
      </div>
    )
  }

  function submitEdit() {
    if (!editing) return
    const { key, draftId, elements } = editing
    setEditing(null)
    setEditError(null)
    setBgFailed((prev) => { const next = { ...prev }; delete next[key]; return next })
    saveSceneInBackground(key, draftId, elements)
  }

  // "Save all changes": every scene still waiting for its AI check, one after another, in the background
  const pendingDraftCount = Object.entries(screenplay?.scenesByKey ?? {}).filter(([k, d]) => d?.draft === true && !bgSaving[k]).length + (editing?.dirty ? 1 : 0)
  async function saveAllChanges() {
    if (saveAll) return
    if (!(await flushEdit())) return
    const queue = Object.entries(screenplay?.scenesByKey ?? {}).filter(([k, d]) => d?.draft === true && Array.isArray(d.elements) && d.elements.length > 0 && !bgSaving[k])
    if (queue.length === 0) return
    setSaveAll({ done: 0, total: queue.length })
    for (const [key, d] of queue) {
      await saveSceneInBackground(key, d.id, editableElementsOf(d))
      setSaveAll((prev) => prev && { ...prev, done: prev.done + 1 })
    }
    setSaveAll(null)
  }

  function openSceneForm(position) {
    setSceneForm({ position, intExt: 'INT', location: '', timeOfDay: 'DAY', oneLiner: '', estimatedMinutes: 2 })
    setSceneChangeError(null)
  }

  // Adds the new scene to the scene list (later scenes move down by one),
  // then either asks the AI to write it or leaves the user's line as a blank
  // scene to edit by hand.
  async function submitNewScene(writeWithAi) {
    if (!sceneForm || !sceneForm.location.trim() || !sceneForm.oneLiner.trim()) return
    await createScene(sceneForm, writeWithAi)
  }

  // Adds a scene to the scene list (later scenes move down by one), then either has the AI write it or leaves it blank. The "Add a
  // scene" form and the voice agent both come here.
  async function createScene(spec, writeWithAi) {
    setIsChangingScenes(true)
    setSceneChangeError(null)
    try {
      const dialogueLanguage = draftOf(sceneIndex)?.dialogueLanguage ?? 'or'
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/scenes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...spec, episodeIndex: group.episodeIndex, blank: !writeWithAi, dialogueLanguage }),
      })
      const data = await response.json()
      if (!response.ok) {
        setSceneChangeError(data.error || t.genericError)
        setIsChangingScenes(false)
        return false
      }
      setEditing(null)
      setEditFixes(null)
      setSceneForm(null)
      await onSceneListChanged?.(data.sceneList)
      setSelectedIndex(data.sceneIndex)
      setScenesMoved(true)
      setIsChangingScenes(false)
      if (writeWithAi) await screenplay?.onWriteScene?.(group.episodeIndex, data.sceneIndex, dialogueLanguage)
      return true
    } catch {
      setSceneChangeError(t.genericError)
      setIsChangingScenes(false)
      return false
    }
  }

  // The voice agent asked for scene-list changes: new scenes are made at once (like the "Add a scene" buttons); a deletion waits for a click.
  async function runAgentSceneActions(actions, report, V = (en) => en) {
    // adding a scene closes the open edit: typed-but-unsaved words are first saved as a draft, never thrown away
    if (editing?.dirty && (actions ?? []).some((a) => a.action === 'add_scene' || a.action === 'rename_everywhere') && !(await flushEdit())) {
      setSceneChangeError(t.draftSaveFailed)
      report?.done(report.step(''), V('Your edit could not be saved as a draft, so nothing was changed. Try again.', 'ତୁମ ଏଡିଟ୍ ଡ୍ରାଫ୍ଟରେ ସେଭ୍ ହେଲା ନାହିଁ, ତେଣୁ କିଛି ବଦଳିନି। ପୁଣି ଚେଷ୍ଟା କର।'), 'error')
      return
    }
    const total = (actions ?? []).filter((a) => a.action === 'add_scene').length
    let cursor = sceneIndex
    let afterCount = 0
    let n = 0
    for (const a of actions ?? []) {
      if (a.action === 'delete_scene') {
        setAgentDelete(sceneIndex)
        report?.done(report.step(''), V(`Waiting for your OK to delete scene ${numberOf(scene, sceneIndex)} — see the yellow box above the script.`, `ସିନ୍ ${numberOf(scene, sceneIndex)} ହଟାଇବା ପାଇଁ ତୋ ଅନୁମତି ଅପେକ୍ଷା — ସ୍କ୍ରିପ୍ଟ ଉପରେ ହଳଦିଆ ବାକ୍ସ ଦେଖ।`), 'ok')
        continue
      }
      if (a.action === 'rename_everywhere') {
        const id = report?.step(V(`Renaming ${a.from} → ${a.to} in the whole script …`, `ପୂରା ସ୍କ୍ରିପ୍ଟରେ ${a.from} → ${a.to} ବଦଳାଉଛି …`))
        const r = await renameCharacterEverywhere(a.from, a.to, false)
        report?.done(id, r
          ? V(`Renamed ${a.from} → ${a.to}: ${r.scenes} scene(s), ${r.speakerLines} speaking line(s), ${r.mentions} mention(s) in the words.`, `${a.from} → ${a.to} ବଦଳିଲା: ${r.scenes}ଟି ସିନ୍, ${r.speakerLines}ଟି କହିବା ଲାଇନ୍, ଲେଖା ଭିତରେ ${r.mentions}ଟି।`)
          : V(`Could not rename ${a.from}.`, `${a.from} ବଦଳାଇ ପାରିଲିନି।`), r ? 'ok' : 'error')
        continue
      }
      if (a.action !== 'add_scene') continue
      n += 1
      const position = a.where === 'before' ? cursor : cursor + 1 + afterCount
      if (a.where === 'before') cursor += 1; else afterCount += 1
      const id = report?.step(V(`Adding scene ${n} of ${total}: ${a.intExt}. ${a.location} - ${a.timeOfDay} — writing it …`, `${total}ରୁ ${n} ନମ୍ବର ସିନ୍ ଯୋଡ଼ୁଛି: ${a.intExt}. ${a.location} - ${a.timeOfDay} — ଲେଖୁଛି …`))
      const ok = await createScene({ position, intExt: a.intExt, location: a.location, timeOfDay: a.timeOfDay, oneLiner: a.oneLiner, estimatedMinutes: a.minutes }, a.write !== false)
      report?.done(id, ok ? V(`Scene ${n} added${a.write !== false ? ' and written' : ' (blank)'}: ${a.location}.`, `ସିନ୍ ${n} ଯୋଡ଼ିଲି${a.write !== false ? ' ଓ ଲେଖିଲି' : ' (ଖାଲି)'}: ${a.location}।`) : V(`Scene ${n} could not be added.`, `ସିନ୍ ${n} ଯୋଡ଼ିହେଲା ନାହିଁ।`), ok ? 'ok' : 'error')
      if (!ok) break
    }
  }

  // "Rename a character everywhere": check how many places, then change them (each scene becomes a new version, so Undo works)
  async function renameCharacterEverywhere(from, to, preview) {
    if (editing?.dirty && !preview && !(await flushEdit())) return null
    setIsChangingScenes(true)
    setSceneChangeError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/rename-character`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to, preview }),
      })
      const data = await response.json()
      setIsChangingScenes(false)
      if (!response.ok) { setSceneChangeError(data.error || t.genericError); return null }
      if (!preview) {
        setEditing(null)
        setEditFixes(null)
        await onSceneListChanged?.(data.sceneList)
      }
      return data
    } catch {
      setSceneChangeError(t.genericError)
      setIsChangingScenes(false)
      return null
    }
  }

  // "Import episodes from a Word file": read the file (preview), then replace the ticked episodes; Undo brings the old ones back
  async function sendImportFile(file, extra) {
    const body = new FormData()
    body.append('file', file)
    for (const [key, value] of Object.entries(extra ?? {})) body.append(key, value)
    const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/screenplay-import`, { method: 'POST', body })
    return { ok: response.ok, data: await response.json().catch(() => ({})) }
  }
  async function previewImport(file) {
    if (!file) return
    setSceneChangeError(null)
    setImportForm((form) => ({ ...form, file, preview: null, busy: true, done: null }))
    try {
      const { ok, data } = await sendImportFile(file)
      if (!ok) { setSceneChangeError(data.error || t.genericError); setImportForm((form) => ({ ...form, file: null, busy: false })); return }
      const picked = data.episodes.filter((e) => e.exists).map((e) => e.number)
      setImportForm((form) => ({ ...form, preview: data, picked, busy: false, lastImport: data.lastImport }))
    } catch {
      setSceneChangeError(t.genericError)
      setImportForm((form) => ({ ...form, file: null, busy: false }))
    }
  }
  async function applyImport() {
    if (editing?.dirty && !(await flushEdit())) return
    setSceneChangeError(null)
    setImportForm((form) => ({ ...form, busy: true }))
    try {
      const { ok, data } = await sendImportFile(importForm.file, { apply: '1', episodes: JSON.stringify(importForm.picked) })
      if (!ok) { setSceneChangeError(data.error || t.genericError); setImportForm((form) => ({ ...form, busy: false })); return }
      setEditing(null)
      setEditFixes(null)
      await onSceneListChanged?.(data.sceneList)
      setImportForm({ file: null, preview: null, picked: [], busy: false, done: t.sceneImportDone(data.imported.length), lastImport: data.lastImport })
    } catch {
      setSceneChangeError(t.genericError)
      setImportForm((form) => ({ ...form, busy: false }))
    }
  }
  async function undoImport() {
    setSceneChangeError(null)
    setImportForm((form) => ({ ...form, busy: true }))
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/screenplay-import/undo`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) { setSceneChangeError(data.error || t.genericError); setImportForm((form) => ({ ...form, busy: false })); return }
      setEditing(null)
      setEditFixes(null)
      await onSceneListChanged?.(data.sceneList)
      setImportForm({ file: null, preview: null, picked: [], busy: false, done: t.sceneImportUndone, lastImport: data.lastImport })
    } catch {
      setSceneChangeError(t.genericError)
      setImportForm((form) => ({ ...form, busy: false }))
    }
  }
  async function openImportForm() {
    setImportForm({ file: null, preview: null, picked: [], busy: false, done: null, lastImport: null })
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/screenplay-import`)
      if (response.ok) { const data = await response.json(); setImportForm((form) => (form ? { ...form, lastImport: data.lastImport } : form)) }
    } catch { /* the Undo button just stays hidden */ }
  }

  // "Add multiple scenes": one box with what happens in each scene. Headings are worked out; each scene is then made and written
  // one after another, using only the writer's own words for it.
  async function createMultipleScenes() {
    const contexts = splitSceneContexts(multiForm?.text)
    if (contexts.length === 0) return
    if (editing?.dirty && !(await flushEdit())) return
    setSceneChangeError(null)
    setMultiProgress({ step: 'planning', index: 0, total: contexts.length })
    let plan = []
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/scenes/plan`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contexts }),
      })
      if (response.ok) plan = (await response.json()).scenes ?? []
    } catch { /* plain headings are used; they can be edited afterwards */ }
    let position = multiForm.where === 'before' ? sceneIndex : multiForm.where === 'end' ? scenes.length : sceneIndex + 1
    let made = 0
    for (let i = 0; i < contexts.length; i += 1) {
      setMultiProgress({ step: 'writing', index: i + 1, total: contexts.length })
      const p = plan[i] ?? {}
      const ok = await createScene({
        position: position + i, intExt: p.intExt ?? 'INT', location: p.location ?? 'LOCATION', timeOfDay: p.timeOfDay ?? 'DAY',
        oneLiner: contexts[i], estimatedMinutes: p.estimatedMinutes ?? 2, strictContext: true,
      }, true)
      if (!ok) break
      made += 1
    }
    setMultiProgress(null)
    if (made === contexts.length) setMultiForm(null)
  }

  // ---- the scene list: drag to move, right-click menu, duplicate, heading ----
  async function sceneListCall(path, method, body) {
    if (editing?.dirty && !(await flushEdit())) return null
    setIsChangingScenes(true)
    setSceneChangeError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/scenes${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, episodeIndex: group.episodeIndex }),
      })
      const data = await response.json()
      if (!response.ok) { setSceneChangeError(data.error || t.genericError); setIsChangingScenes(false); return null }
      setEditing(null)
      setEditFixes(null)
      await onSceneListChanged?.(data.sceneList)
      setSelectedIndex(data.sceneIndex ?? 0)
      setScenesMoved(true)
      setIsChangingScenes(false)
      return data
    } catch {
      setSceneChangeError(t.genericError)
      setIsChangingScenes(false)
      return null
    }
  }

  const moveScene = (from, to) => (from === to ? null : sceneListCall('/move', 'POST', { from, to }))
  const duplicateScene = (index) => sceneListCall('/duplicate', 'POST', { sceneIndex: index })
  async function saveHeading() {
    if (!headingForm || !headingForm.location.trim() || !headingForm.timeOfDay.trim()) return
    const done = await sceneListCall('/heading', 'PATCH', { sceneIndex: headingForm.index, intExt: headingForm.intExt, location: headingForm.location, timeOfDay: headingForm.timeOfDay })
    if (done) setHeadingForm(null)
  }
  function openHeadingForm(index) {
    const s = scenes[index]
    setHeadingForm({ index, intExt: s?.intExt === 'EXT' ? 'EXT' : 'INT', location: s?.location?.[language] ?? s?.location?.en ?? '', timeOfDay: String(s?.timeOfDay ?? 'DAY') })
  }
  // dropping before / after the scene under the pointer: where it lands in the list once it has left its old place
  function dropScene() {
    if (!drag || drag.over === null) { setDrag(null); return }
    const insertAt = drag.after ? drag.over + 1 : drag.over
    const to = drag.from < insertAt ? insertAt - 1 : insertAt
    const from = drag.from
    setDrag(null)
    moveScene(from, to)
  }
  function runMenu(action, index) {
    setCtxMenu(null)
    selectScene(index, false)
    if (action === 'edit') startEditing(index)
    else if (action === 'heading') openHeadingForm(index)
    else if (action === 'before') openSceneForm(index)
    else if (action === 'after') openSceneForm(index + 1)
    else if (action === 'duplicate') duplicateScene(index)
    else if (action === 'up') moveScene(index, index - 1)
    else if (action === 'down') moveScene(index, index + 1)
    else if (action === 'delete') { if (window.confirm(t.sceneDeleteConfirm(numberOf(scenes[index], index)))) removeScene(index) }
  }

  async function stepSceneHistory(direction) {
    setIsChangingScenes(true)
    setSceneChangeError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${direction}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneListId: sceneList.id, episodeIndex: group.episodeIndex, sceneIndex }),
      })
      const data = await response.json()
      if (!response.ok) setSceneChangeError(data.error || t.genericError)
      else {
        setEditFixes(null)
        onSceneSaved?.(selectedKey, data)
      }
    } catch {
      setSceneChangeError(t.genericError)
    }
    setIsChangingScenes(false)
  }

  async function deleteSelectedScene() {
    if (!window.confirm(t.sceneDeleteConfirm(numberOf(scene, sceneIndex)))) return
    await removeScene()
  }

  async function removeScene(index = sceneIndex) {
    setAgentDelete(null)
    setIsChangingScenes(true)
    setSceneChangeError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/scenes`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ episodeIndex: group.episodeIndex, sceneIndex: index }),
      })
      const data = await response.json()
      if (!response.ok) {
        setSceneChangeError(data.error || t.genericError)
      } else {
        setEditing(null)
        setEditFixes(null)
        await onSceneListChanged?.(data.sceneList)
        setSelectedIndex(Math.max(0, index - 1))
        setScenesMoved(true)
      }
    } catch {
      setSceneChangeError(t.genericError)
    }
    setIsChangingScenes(false)
  }

  const characterNames = useMemo(() => collectCharacterNames({
    sheetNames: projectCharacterNames ?? [],
    sceneListNames: sceneList.characterNames ?? [],
    drafts: Object.values(screenplay?.scenesByKey ?? {}),
  }), [projectCharacterNames, sceneList.characterNames, screenplay?.scenesByKey])
  const handleDocChange = useCallback((elements) => setEditing((prev) => (prev ? { ...prev, elements, dirty: true } : prev)), [])
  const handleDocCursor = useCallback((el) => { editCursorRef.current = el }, [])
  // The line the writer's cursor was last in (the voice orb inserts after it).
  const editCursorRef = useRef(null)
  useEffect(() => {
    editCursorRef.current = null
  }, [editing?.key])
  // Voice lines arrive for the open edit: put them in and make them glow for a moment.
  function insertVoiceLines(data) {
    // the agent changed or removed lines (or wrote the scene again): the whole edit is replaced by its result
    if (Array.isArray(data.fullElements)) {
      setEditing((prev) => prev && {
        ...prev,
        elements: data.fullElements.map((e) => ({ type: e.type, character: e.character ?? '', characterModifier: e.characterModifier ?? 'none', parenthetical: e.parenthetical ?? '', text: e.text ?? '' })),
        voiceGlow: null,
        version: Date.now(),
        focusAt: { el: null, end: true },
        dirty: true,
      })
      return
    }
    const added = (data.elements ?? []).map((e) => ({
      type: e.type,
      character: e.character ?? '',
      characterModifier: 'none',
      parenthetical: e.parenthetical ?? '',
      text: e.text ?? '',
    }))
    setEditing((prev) => {
      if (!prev) return prev
      const at = Math.max(0, Math.min(prev.elements.length, data.insertAfter ?? prev.elements.length))
      return {
        ...prev,
        elements: [...prev.elements.slice(0, at), ...added, ...prev.elements.slice(at)],
        voiceGlow: { from: at, count: added.length, at: Date.now() },
        version: Date.now(),
        focusAt: { el: Math.max(0, at + added.length - 1), end: true },
        dirty: true,
      }
    })
    setTimeout(() => setEditing((prev) => prev && { ...prev, voiceGlow: null }), 4000)
  }

  async function startCheck() {
    // Same batching as the server: scenes are checked 4 at a time, one language per batch.
    const perLanguage = {}
    allDrafts.forEach((d) => { const lang = d.dialogueLanguage || 'en'; perLanguage[lang] = (perLanguage[lang] ?? 0) + 1 })
    const calls = Math.max(1, Object.values(perLanguage).reduce((n, count) => n + Math.ceil(count / 4), 0))
    if (!window.confirm(t.movieScriptCheckConfirm(allDrafts.length, calls))) return
    setCheckError(null)
    setShowReport(false)
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/script-check`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) {
        setCheckError(data.error || t.genericError)
        return
      }
      pollCheck()
    } catch {
      setCheckError(t.genericError)
    }
  }

  const rowsFor = (text, width) => Math.max(1, (text ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0))

  function renderElements(elements) {
    return elements.map((element, index) => {
      const text = screenplayText(element.text, language)
      const parenthetical = screenplayText(element.parenthetical, language)
      if (element.type === 'dialogue') {
        const modifier = element.characterModifier && element.characterModifier !== 'none' ? ` (${element.characterModifier})` : ''
        return (
          <div key={index} className="script-dialogue" data-el={index}>
            <p className="script-character">{element.character}{modifier}</p>
            {parenthetical && <p className="script-parenthetical">({parenthetical})</p>}
            <p className="script-line">{text}</p>
          </div>
        )
      }
      if (element.type === 'transition') return <p key={index} data-el={index} className="script-transition">{text}</p>
      if (element.type === 'flashback') {
        return (
          <p key={index} data-el={index} className="script-action"><strong>FLASH - {element.character}'S POV:</strong> {text}</p>
        )
      }
      return <p key={index} data-el={index} className="script-action">{text}</p>
    })
  }

  // The heading form opens right inside the scene it belongs to (not at the top of the page)
  function renderHeadingForm(index) {
    if (headingForm?.index !== index) return null
    return (
      <div className="script-agent-ask script-heading-form" role="group" aria-label={t.sceneMenuHeading} onClick={(event) => event.stopPropagation()}>
        <label>{t.headingFormIntExt}
          <select value={headingForm.intExt} onChange={(e) => setHeadingForm({ ...headingForm, intExt: e.target.value })}><option value="INT">INT</option><option value="EXT">EXT</option></select>
        </label>
        <label>{t.headingFormPlace}
          <input value={headingForm.location} onChange={(e) => setHeadingForm({ ...headingForm, location: e.target.value })} />
        </label>
        <label>{t.headingFormTime}
          <input value={headingForm.timeOfDay} list="scene-time-of-day" onChange={(e) => setHeadingForm({ ...headingForm, timeOfDay: e.target.value })} />
          <datalist id="scene-time-of-day"><option value="DAY" /><option value="NIGHT" /><option value="MORNING" /><option value="EVENING" /><option value="DAWN" /><option value="DUSK" /></datalist>
        </label>
        <button type="button" className="cancel-button" onClick={() => setHeadingForm(null)}>{t.episodeRenameCancel}</button>
        <button type="button" className="choose-button" onClick={saveHeading} disabled={isChangingScenes || !headingForm.location.trim() || !headingForm.timeOfDay.trim()}>{t.headingFormSave}</button>
      </div>
    )
  }
  // In edit mode the heading is clickable, like any line of the scene
  const slugClick = (index) => (editMode ? (event) => { event.stopPropagation(); selectScene(index, false); openHeadingForm(index) } : undefined)
  // a heading form opened from the scene menu: bring its scene into view
  useEffect(() => {
    if (headingForm) document.getElementById(`movie-script-scene-${headingForm.index}`)?.scrollIntoView({ block: 'nearest' })
  }, [headingForm?.index])

  function renderEditableScene(index, s) {
    return (
      <div key={index} id={`movie-script-scene-${index}`} className="script-scene is-selected is-editing script-scene-doc" style={tagOf(index) ? { boxShadow: `-6px 0 0 -2px ${SCENE_TAG_COLORS[tagOf(index).tag]}` } : undefined}>
        <p className="script-slug" onClick={slugClick(index)} title={editMode ? t.headingClickHint : undefined} style={editMode ? { cursor: 'pointer' } : undefined}>
          <span className="script-scene-number script-scene-number-left">{numberOf(s, index)}</span>
          {movieSlugline(s)}
          <span className="script-scene-number script-scene-number-right">{numberOf(s, index)}</span>
        </p>
        {renderHeadingForm(index)}
        {renderTagBox(index)}
        {renderMobileTag(index)}
        <ScriptEditor
          ref={editorRef}
          elements={editing.elements}
          version={editing.version}
          glow={editing.voiceGlow}
          focusAt={editing.focusAt}
          names={characterNames}
          onChange={handleDocChange}
          onCursor={handleDocCursor}
          onActiveType={setActiveLineType}
          onSave={submitEdit}
        />
        <div className="script-edit-submit-bar">
          <p>{t.movieScriptEditSubmitNote}</p>
          <div>
            <button type="button" className="cancel-button" onClick={() => setEditing(null)}>{t.aiMovieReviseSceneCancelButton}</button>
            <button type="button" className="choose-button" onClick={submitEdit}>{t.scriptEditSubmitButton}</button>
          </div>
          {editError && <p className="feedback-note">{editError}</p>}
        </div>
      </div>
    )
  }

  const isChecking = check?.status === 'running'
  // In script order (the check itself runs one language at a time).
  const report = (Array.isArray(check?.report) ? [...check.report] : []).sort(
    (a, b) => (a.episodeIndex ?? -1) - (b.episodeIndex ?? -1) || a.sceneIndex - b.sceneIndex
  )
  const reportFixCount = report.reduce((n, r) => n + (r.fixes?.length ?? 0), 0)
  const sceneLabelFor = (entry) => {
    const g = groups.find((x) => x.episodeIndex === entry.episodeIndex) ?? groups[0]
    const s = g?.scenes?.[entry.sceneIndex]
    return t.movieScriptCheckSceneLabel(numberOf(s, entry.sceneIndex), s ? movieSlugline(s) : '')
  }

  // In edit mode the card is moved to <body> so nothing above it (menus, glass panels) can clip or cover it.
  const screenplayCard = (
      <div className={`ai-movie-screenplay-current-card${editMode ? ' is-edit-mode' : ''}`}>
        {editMode && <p className="script-edit-mode-hint">{t.editModeHint}</p>}
        {/* Changing episode: a pane of glass sweeps across the card. */}
        {groups.length > 1 && turn !== 'open' && (
          <div className="glass-sweep-layer" aria-hidden="true">
            <div key={`sweep-${groupIndex}`} className={`glass-sweep glass-sweep-${turn}`} />
          </div>
        )}
        {groups.length > 1 && (
          <div className="ai-movie-screenplay-nav episode-title-bar">
            <button type="button" className="ai-movie-screenplay-nav-button" aria-label="Previous episode" disabled={groupIndex === 0}
              onClick={async () => { if (!(await flushEdit())) return; setTurn('prev'); setGroupIndex((i) => Math.max(0, i - 1)) }}>‹</button>
            <div key={`title-${groupIndex}`} className={`episode-title episode-title-${turn}`}>
              <span className="episode-title-kicker">{t.episodeLabel} {groupIndex + 1} <span>/ {groups.length}</span></span>
              {renaming && renaming.index === group.episodeIndex ? (
                <span className="episode-title-edit">
                  <input aria-label={t.episodeRenameLabel} value={renaming.text} autoFocus onChange={(e) => setRenaming({ ...renaming, text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') saveEpisodeName(); if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null) } }} />
                  <button type="button" className="choose-button" onClick={saveEpisodeName} disabled={!renaming.text.trim()}>{t.episodeRenameSave}</button>
                  <button type="button" className="cancel-button" onClick={() => { setRenaming(null); setRenameError(null) }}>{t.episodeRenameCancel}</button>
                  {renameError && <span className="feedback-note">{renameError}</span>}
                </span>
              ) : (
                <>
                  {group.title && <span className="episode-title-name">{group.title}</span>}
                  {deckId && group.episodeIndex !== null && <button type="button" className="episode-rename-button" title={t.episodeRenameButton} aria-label={t.episodeRenameButton} onClick={() => { setRenaming({ index: group.episodeIndex, text: group.title }); setRenameError(null) }}>✏ {t.episodeRenameButton}</button>}
                </>
              )}
            </div>
            <button type="button" className="ai-movie-screenplay-nav-button" aria-label="Next episode" disabled={groupIndex === groups.length - 1}
              onClick={async () => { if (!(await flushEdit())) return; setTurn('next'); setGroupIndex((i) => Math.min(groups.length - 1, i + 1)) }}>›</button>
          </div>
        )}
        <RuntimeSummary total={group.total} target={group.target} t={t} />
        {Object.values(tagCounts).some((n) => n > 0) && (
          <div className="scene-tag-summary">
            {Object.keys(SCENE_TAG_COLORS).filter((tg) => tagCounts[tg] > 0).map((tg) => (
              <span key={tg} className="scene-tag-chip"><i style={{ background: SCENE_TAG_COLORS[tg] }} />{t.sceneTagLabels[tg]} {tagCounts[tg]}</span>
            ))}
            {taskIndexes.length > 0 && (
              <>
                <button type="button" className={`cancel-button${onlyTasks ? ' is-active' : ''}`} onClick={() => setOnlyTasks((v) => !v)}>{onlyTasks ? t.tagShowAll : t.tagOnlyTasks(taskIndexes.length)}</button>
                <button type="button" className="cancel-button" onClick={goToNextTask}>{t.tagNext}</button>
              </>
            )}
          </div>
        )}
        {editors.length > 0 && (
          <p className="script-tools-editing-note sync-editors">
            ✎ {editors.map((e) => t.syncEditing(e.label, conflictLabel(e.key))).join(' · ')}
          </p>
        )}
        {Object.entries(conflicts).map(([key, c]) => (
          <div key={key} className="script-agent-ask sync-conflict" role="alert">
            <span>{t.syncConflict(conflictLabel(key), c.by)}</span>
            <button type="button" className="cancel-button" onClick={() => takeTheirs(key)}>{t.syncTakeTheirs}</button>
            <button type="button" className="choose-button" onClick={() => keepMine(key)}>{t.syncKeepMine}</button>
          </div>
        ))}
        {agentDelete !== null && agentDelete === sceneIndex && (
          <div className="script-agent-ask" role="alert">
            <span>{t.voiceDeleteAsk(numberOf(scene, sceneIndex))}</span>
            <button type="button" className="cancel-button" onClick={() => setAgentDelete(null)}>{t.voiceDeleteKeep}</button>
            <button type="button" className="choose-button" onClick={() => removeScene()} disabled={isChangingScenes}>{t.voiceDeleteConfirm}</button>
          </div>
        )}

        {scenes.length > 0 && (
          <div className="script-workspace">
            <aside className="script-navigator" aria-label={t.scriptEpisodeScenesTitle(groupIndex + 1)}>
              <p className="script-panel-title">{t.scriptEpisodeScenesTitle(groupIndex + 1)}</p>
              <div className="script-navigator-list">
                {scenes.map((s, index) => (
                  <div
                    key={index}
                    className={`script-nav-row${onlyTasks && !isTask(index) ? ' is-filtered-out' : ''}${drag?.from === index ? ' is-dragging' : ''}${drag && drag.over === index ? (drag.after ? ' is-drop-after' : ' is-drop-before') : ''}`}
                    draggable
                    title={t.sceneDragHint}
                    onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(index)); setDrag({ from: index, over: null, after: false }) }}
                    onDragOver={(event) => {
                      if (!drag) return
                      event.preventDefault()
                      const rect = event.currentTarget.getBoundingClientRect()
                      const after = event.clientY > rect.top + rect.height / 2
                      if (drag.over !== index || drag.after !== after) setDrag({ ...drag, over: index, after })
                    }}
                    onDrop={(event) => { event.preventDefault(); dropScene() }}
                    onDragEnd={() => setDrag(null)}
                    onContextMenu={(event) => { event.preventDefault(); setCtxMenu({ x: event.clientX, y: event.clientY, index }) }}
                  >
                    <button type="button" className={`script-nav-item${index === sceneIndex ? ' is-active' : ''}${draftOf(index) ? ' is-written' : ''}`} onClick={() => selectScene(index, true)}>
                      <span className="script-nav-number">{numberOf(s, index)}</span>
                      {tagOf(index) && <span className="scene-tag-dot" style={{ background: SCENE_TAG_COLORS[tagOf(index).tag] }} title={`${t.sceneTagLabels[tagOf(index).tag]}${tagOf(index).note ? ` — ${tagOf(index).note}` : ''}`} />}
                      <span className="script-nav-heading">{movieSlugline(s)}</span>
                      <span className="script-nav-duration">
                        {typeof s.estimatedMinutes === 'number' ? t.aiMovieShortDuration(s.estimatedMinutes) : ''}
                        {draftOf(index) ? '' : ` · ${t.movieScriptNotWrittenShort}`}
                      </span>
                    </button>
                    <button type="button" className="script-nav-more" aria-label={t.sceneMenuMore} title={t.sceneMenuMore} onClick={(event) => { event.stopPropagation(); const r = event.currentTarget.getBoundingClientRect(); setCtxMenu({ x: r.left, y: r.bottom + 4, index }) }}>⋮</button>
                  </div>
                ))}
              </div>
            </aside>

            <div className="script-page-column">
              <div className="script-theme-switch" role="group" aria-label={t.scriptThemeLabel}>
                {['light', 'dark'].map((mode) => (
                  <button key={mode} type="button" className={`script-theme-option${scriptTheme === mode ? ' is-active' : ''}`} onClick={() => onChangeScriptTheme(mode)}>
                    {mode === 'light' ? t.scriptThemeLight : t.scriptThemeDark}
                  </button>
                ))}
                <button type="button" className={`script-theme-option script-edit-mode-toggle${editMode ? ' is-active' : ''}`} aria-pressed={editMode}
                  onClick={() => { const next = !editMode; setEditMode(next); if (next && !editing && draftOf(sceneIndex)) startEditing(sceneIndex) }}>
                  {editMode ? t.editModeOff : t.editModeOn}
                </button>
              </div>
              <div className="script-zoom" role="group" aria-label={t.pageZoomLabel}>
                <button type="button" onClick={() => changeScriptZoom(scriptZoom - 0.1)} aria-label={t.pageZoomOut} disabled={scriptZoom <= 0.5}>−</button>
                <button type="button" className="script-zoom-value" onClick={() => changeScriptZoom(1)} title={t.pageZoomReset}>{Math.round(scriptZoom * 100)}%</button>
                <button type="button" onClick={() => changeScriptZoom(scriptZoom + 0.1)} aria-label={t.pageZoomIn} disabled={scriptZoom >= 2.5}>+</button>
              </div>
              <div className="script-stage">
                <div key={`group-${groupIndex}`} className={`script-page script-page-${scriptTheme} script-turn-${turn}`} style={scriptZoom === 1 ? undefined : { zoom: scriptZoom }}>
                  {scenes.map((s, index) => {
                    if (editing?.key === keyOf(index)) return renderEditableScene(index, s)
                    const d = draftOf(index)
                    return (
                      <div
                        key={index}
                        id={`movie-script-scene-${index}`}
                        className={`script-scene${index === sceneIndex ? ' is-selected' : ''}${d ? '' : ' is-unwritten'}`}
                        style={{ '--scene-order': index, ...(tagOf(index) ? { boxShadow: `-6px 0 0 -2px ${SCENE_TAG_COLORS[tagOf(index).tag]}` } : {}), ...(onlyTasks && !isTask(index) ? { display: 'none' } : {}) }}
                        onClick={(event) => {
                          selectScene(index, false)
                          // in edit mode a click on any written scene opens it for typing right where you clicked
                          if (editMode && d && editing?.key !== keyOf(index)) {
                            const focusElement = Number(event.target.closest?.('[data-el]')?.dataset.el)
                            if (!editing || !editing.dirty) startEditing(index, focusElement)
                            else flushEdit().then((saved) => { if (saved) startEditing(index, focusElement) })
                          }
                        }}
                        onDoubleClick={() => d && !editing && startEditing(index)}
                        title={d ? (editMode ? undefined : t.scriptEditDoubleClickHint) : undefined}
                      >
                        <p className="script-slug" onClick={slugClick(index)} title={editMode ? t.headingClickHint : undefined} style={editMode ? { cursor: 'pointer' } : undefined}>
                          <span className="script-scene-number script-scene-number-left">{numberOf(s, index)}</span>
                          {movieSlugline(s)}
                          <span className="script-scene-number script-scene-number-right">{numberOf(s, index)}</span>
                        </p>
                        {renderHeadingForm(index)}
                        {renderTagBox(index)}
                        {renderMobileTag(index)}
                        {d && Array.isArray(d.elements) ? (
                          renderElements(d.elements)
                        ) : (
                          <p className="script-outline">{s.oneLiner?.[language] ?? s.oneLiner?.en ?? ''} <span>— {t.movieScriptNotWrittenLabel}</span></p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
                {/* "Save all changes": every scene still waiting for its AI check, in the background */}
                {(pendingDraftCount > 0 || saveAll) && (
                  <div className="script-check">
                    <div className="script-check-row">
                      <button type="button" className="choose-button" onClick={saveAllChanges} disabled={Boolean(saveAll)}>
                        {saveAll ? t.saveAllRunning(saveAll.done, saveAll.total) : t.saveAllButton(pendingDraftCount)}
                      </button>
                    </div>
                    <p className="script-check-note">{t.saveAllNote}</p>
                  </div>
                )}
                {/* The whole-script check sits at the very end: after the last episode. */}
                {allDrafts.length > 0 && groupIndex === groups.length - 1 && (
                  <div className={`script-check${isChecking ? ' is-running' : ''}`}>
                    <div className="script-check-row">
                      <button type="button" className="choose-button" onClick={startCheck} disabled={isChecking}>
                        {isChecking ? t.movieScriptCheckRunningLabel(check.doneScenes, check.totalScenes) : t.aiMovieScriptCheckButton}
                      </button>
                      {!isChecking && check?.status === 'done' && (
                        <button type="button" className="cancel-button" onClick={() => setShowReport((v) => !v)}>
                          {showReport ? t.aiMovieScriptCheckHideReport : t.movieScriptCheckShowReport(reportFixCount, report.length)}
                        </button>
                      )}
                    </div>
                    {isChecking && (
                      <div className="script-check-progress" aria-hidden="true">
                        <span style={{ width: `${check.totalScenes ? Math.round((check.doneScenes / check.totalScenes) * 100) : 5}%` }} />
                      </div>
                    )}
                    <p className="script-check-note">{isChecking ? t.aiMovieScriptCheckRunningNote : t.movieScriptCheckNote}</p>
                    {checkError && <p className="feedback-note">{checkError}</p>}
                    {showReport && !isChecking && (
                      <div className="script-check-report">
                        {report.map((entry, i) => (
                          <div key={i} className="script-check-report-beat">
                            <p className="script-check-report-title">{sceneLabelFor(entry)}</p>
                            {entry.error ? (
                              <p className="feedback-note">{t.aiMovieScriptCheckBeatFailed}</p>
                            ) : entry.fixes?.length ? (
                              <ul>{entry.fixes.map((fix, j) => <li key={j}>{fix}</li>)}</ul>
                            ) : (
                              <p className="script-check-note">{entry.changed ? t.movieScriptCheckChangedNote(entry.changed) : t.scriptEditNoFixesNote}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              {screenplay && (() => {
                const base = `${BACKEND_URL}/api/scene-lists/${sceneList.id}/screenplay-pdf`
                const episodeUrl = group.episodeIndex === null ? `${base}?` : `${base}?episode=${group.episodeIndex}&`
                return (
                  <div className="script-download-bar">
                    <DownloadChoiceButton
                      t={t}
                      label={group.episodeIndex === null ? t.screenplayDownloadFilm : t.screenplayDownloadEpisode(group.episodeIndex + 1)}
                      pdfUrl={episodeUrl}
                      excelUrl={`${episodeUrl}format=docx`}
                      excelLabel={t.downloadFormatWord}
                    />
                    {/* admin only (the writer's login has no access): the narrated "approval format", not the shoot format */}
                    {!onProgress && (
                      <ApprovalFormatButton key={`approval-${group.episodeIndex}`} sceneListId={sceneList.id} episodeIndex={group.episodeIndex} t={t}
                        label={group.episodeIndex === null ? t.approvalButtonFilm : t.approvalButtonEpisode(group.episodeIndex + 1)} />
                    )}
                    {/* admin only: the screenplay in the director's own layout (empty left half for his notes, "Cut to...." closing every scene) */}
                    {!onProgress && (
                      <DownloadChoiceButton
                        key={`director-${group.episodeIndex}`}
                        t={t}
                        label={group.episodeIndex === null ? t.directorFilm : t.directorEpisode(group.episodeIndex + 1)}
                        pdfUrl={`${BACKEND_URL}/api/scene-lists/${sceneList.id}/director-screenplay${group.episodeIndex === null ? '' : `?episode=${group.episodeIndex}`}`}
                        excelUrl={`${BACKEND_URL}/api/scene-lists/${sceneList.id}/director-screenplay?${group.episodeIndex === null ? '' : `episode=${group.episodeIndex}&`}format=docx`}
                        excelLabel={t.downloadFormatWord}
                      />
                    )}
                    {group.episodeIndex !== null && group.episodeIndex === groups.length - 1 && (
                      <DownloadChoiceButton
                        t={t}
                        label={t.screenplayDownloadAllEpisodes}
                        pdfUrl={base}
                        excelUrl={`${base}?format=docx`}
                        excelLabel={t.downloadFormatWord}
                      />
                    )}
                    {!onProgress && group.episodeIndex !== null && group.episodeIndex === groups.length - 1 && (
                      <ApprovalFormatButton key="approval-all" sceneListId={sceneList.id} all t={t} label={t.approvalButtonAll} />
                    )}
                    {!onProgress && group.episodeIndex !== null && group.episodeIndex === groups.length - 1 && (
                      <DownloadChoiceButton
                        key="director-all"
                        t={t}
                        label={t.directorAll}
                        pdfUrl={`${BACKEND_URL}/api/scene-lists/${sceneList.id}/director-screenplay`}
                        excelUrl={`${BACKEND_URL}/api/scene-lists/${sceneList.id}/director-screenplay?format=docx`}
                        excelLabel={t.downloadFormatWord}
                      />
                    )}
                  </div>
                )
              })()}
            </div>

            {toolsOpen && <div className="script-tools-backdrop" onClick={() => setToolsOpen(false)} />}
            <aside className={`script-tools${toolsOpen ? ' is-sheet-open' : ''}`} aria-label={t.scriptSelectedSceneTitle(numberOf(scene, sceneIndex))}>
              <button type="button" className="script-tools-close cancel-button" onClick={() => setToolsOpen(false)}>✕ {t.sceneToolsClose}</button>
              <p className="script-panel-title">{t.scriptSelectedSceneTitle(numberOf(scene, sceneIndex))}</p>
              <p className="script-tools-heading">{scene ? movieSlugline(scene) : ''}</p>
              {!onProgress && renderTagControls(sceneIndex)}
              <div className="script-tools-meta" key={`meta-${groupIndex}-${sceneIndex}`}>
                {typeof scene?.estimatedMinutes === 'number' && <span>{t.aiMovieSceneDurationLabel(scene.estimatedMinutes)}</span>}
                {scene?.purpose && <span>{t.scenePurposeLabels[scene.purpose]}</span>}
                {scene?.oneLiner && <span><strong>{t.movieScriptOutlineLabel}:</strong> {scene.oneLiner[language] ?? scene.oneLiner.en}</span>}
                {scene?.turn && <span>{t.sceneTurnLabel}: {scene.turn[language] ?? scene.turn.en}</span>}
                {draft?.charactersPresent?.length > 0 && <span>{t.screenplayCharactersLabel}: {draft.charactersPresent.join(', ')}</span>}
                {draft?.dialogueLanguage && <span>{draft.dialogueLanguage === 'or' ? t.dialogueLanguageOdia : draft.dialogueLanguage === 'hi' ? t.dialogueLanguageHindi : t.dialogueLanguageEnglish}</span>}
                {draft?.actionLanguage && draft.actionLanguage !== draft.dialogueLanguage && <span>{t.actionLanguageLabel}: {t.languageNames[draft.actionLanguage]}</span>}
              </div>
              <div className="script-tools-actions">
                {!screenplay ? (
                  <p className="script-tools-editing-note">{t.movieScriptApproveFirstNote}</p>
                ) : !draft ? (
                  <ScreenplayBlock episodeIndex={group.episodeIndex} sceneIndex={sceneIndex} t={t} language={language} screenplay={screenplay} />
                ) : (
                  <>
                    {editing?.key === selectedKey ? (
                      <ScriptToolbar editorRef={editorRef} activeType={activeLineType} lang={t.scriptToolbarLang} onSave={submitEdit} onCancel={() => setEditing(null)} saving={false} dirty={Boolean(editing.dirty)} />
                    ) : (
                      <button type="button" className="choose-button script-edit-start-button" onClick={() => startEditing(sceneIndex)} disabled={Boolean(editing) || isAiWriting || isChecking}>
                        {t.scriptEditStartButton}
                      </button>
                    )}
                    <div className="script-history-buttons">
                      <button
                        type="button" className="cancel-button" onClick={() => stepSceneHistory('undo')}
                        disabled={!(draft.undoSteps > 0) || Boolean(editing) || isAiWriting || isChecking || isChangingScenes}
                        title={t.sceneUndoHint}
                      >
                        {t.sceneUndoButton}{draft.undoSteps > 0 ? ` (${draft.undoSteps})` : ''}
                      </button>
                      <button
                        type="button" className="cancel-button" onClick={() => stepSceneHistory('redo')}
                        disabled={!(draft.redoSteps > 0) || Boolean(editing) || isAiWriting || isChecking || isChangingScenes}
                        title={t.sceneRedoHint}
                      >
                        {t.sceneRedoButton}{draft.redoSteps > 0 ? ` (${draft.redoSteps})` : ''}
                      </button>
                    </div>
                    {editors.find((e) => e.key === selectedKey) && <p className="script-tools-editing-note">✎ {t.syncEditingThis(editors.find((e) => e.key === selectedKey).label)}</p>}
                    {bgSaving[selectedKey] && <p className="script-tools-editing-note">⏳ {t.bgSavingNote}</p>}
                    {!bgSaving[selectedKey] && bgFailed[selectedKey] && <p className="feedback-note">{t.bgSaveFailed}</p>}
                    {!bgSaving[selectedKey] && !bgFailed[selectedKey] && draft?.draft === true && <p className="script-tools-editing-note">✎ {t.draftSavedNote}</p>}
                    {editFixes?.key === selectedKey && (
                      <div className="script-edit-fixes">
                        <p className="script-panel-title">{t.scriptEditFixesTitle}</p>
                        {editFixes.fixes.length === 0 ? <p>{t.scriptEditNoFixesNote}</p> : <ul>{editFixes.fixes.map((fix, i) => <li key={i}>{fix}</li>)}</ul>}
                      </div>
                    )}
                    <ScreenplayBlock
                      episodeIndex={group.episodeIndex} sceneIndex={sceneIndex} t={t} language={language} screenplay={screenplay} toolsOnly
                      editingNote={editing?.key === selectedKey ? t.scriptRequestChangesWhileEditingNote : null}
                    />
                    <LanguageChanger
                      t={t}
                      sceneListId={sceneList.id}
                      episodeIndex={group.episodeIndex}
                      sceneIndex={sceneIndex}
                      sceneNumber={numberOf(scene, sceneIndex)}
                      isSeries={groups.length > 1}
                      draft={draft}
                      blockedNote={editing ? t.languageChangeWhileEditingNote : isAiWriting || isChecking || isChangingScenes ? t.voiceBlockedWhileBusy : null}
                      onDone={() => onReloadScenes?.()}
                    />
                  </>
                )}
              </div>
              {screenplay && <PdfFillPanel backendUrl={BACKEND_URL} sceneListId={sceneList.id} onDone={() => onReloadScenes?.()} />}
              {screenplay && (
                <div className="script-scene-manage">
                  <p className="script-panel-title">{t.sceneManageTitle}</p>
                  {namesOpen ? (
                    <div className="script-scene-form script-names-form">
                      <NamesPlaces embedded backendUrl={BACKEND_URL} sceneListId={sceneList.id} onChanged={() => onReloadScenes?.()} onSceneList={(list) => onSceneListChanged?.(list)} />
                      <div className="script-scene-form-actions">
                        <button type="button" className="cancel-button" onClick={() => setNamesOpen(false)}>{t.sceneNamesBack}</button>
                      </div>
                    </div>
                  ) : renameForm ? (
                    <div className="script-scene-form script-rename-form">
                      <p className="script-tools-heading">{t.sceneRenameTitle}</p>
                      <p className="script-tools-editing-note">{t.sceneRenameHint}</p>
                      <label>{t.sceneRenameFrom}
                        <input type="text" list="rename-character-names" value={renameForm.from} onChange={(event) => setRenameForm({ ...renameForm, from: event.target.value, found: null, done: null })} />
                        <datalist id="rename-character-names">{characterNames.map((name) => <option key={name} value={name} />)}</datalist>
                      </label>
                      <label>{t.sceneRenameTo}
                        <input type="text" value={renameForm.to} onChange={(event) => setRenameForm({ ...renameForm, to: event.target.value, found: null, done: null })} />
                      </label>
                      {renameForm.found && <p className="script-tools-editing-note">{t.sceneRenameFound(renameForm.found)}</p>}
                      {renameForm.done && <p className="dossier-message" role="status">{renameForm.done}</p>}
                      <div className="script-scene-form-actions">
                        <button type="button" className="cancel-button" disabled={isChangingScenes || !renameForm.from.trim() || !renameForm.to.trim()} onClick={async () => { const r = await renameCharacterEverywhere(renameForm.from, renameForm.to, true); if (r) setRenameForm({ ...renameForm, found: r, done: null }) }}>{t.sceneRenameCheck}</button>
                        <button type="button" className="choose-button" disabled={isChangingScenes || !renameForm.found || (renameForm.found.scenes === 0 && renameForm.found.outlineLines === 0)} onClick={async () => { const r = await renameCharacterEverywhere(renameForm.from, renameForm.to, false); if (r) setRenameForm({ from: '', to: '', found: null, done: t.sceneRenameDone(r, renameForm.to.trim().toUpperCase()) }) }}>{t.sceneRenameGo}</button>
                        <button type="button" className="cancel-button" onClick={() => setRenameForm(null)} disabled={isChangingScenes}>{t.sceneNewCancelButton}</button>
                      </div>
                    </div>
                  ) : importForm ? (
                    <div className="script-scene-form script-import-form">
                      <p className="script-tools-heading">{t.sceneImportTitle}</p>
                      <p className="script-tools-editing-note">{t.sceneImportHint}</p>
                      <input type="file" accept=".docx,.txt,.md" disabled={importForm.busy} onChange={(event) => { previewImport(event.target.files?.[0]); event.target.value = '' }} />
                      {importForm.busy && !importForm.preview && <p className="script-tools-editing-note">{t.sceneImportReading}</p>}
                      {importForm.preview && (
                        <>
                          {importForm.preview.episodes.map((e) => (
                            <label key={e.number} className="script-import-episode">
                              <input type="checkbox" disabled={!e.exists || importForm.busy} checked={importForm.picked.includes(e.number)}
                                onChange={(event) => setImportForm({ ...importForm, picked: event.target.checked ? [...importForm.picked, e.number] : importForm.picked.filter((n) => n !== e.number) })} />
                              {' '}{t.sceneImportEpisode(e)} {e.exists ? t.sceneImportNow(e.currentSceneCount) : t.sceneImportMissing}
                            </label>
                          ))}
                          {importForm.preview.warnings?.map((w, i) => <p key={i} className="script-tools-editing-note">⚠ {w}</p>)}
                          <p className="script-tools-editing-note">{t.sceneImportWarnSchedule}</p>
                          <button type="button" className="choose-button" disabled={importForm.busy || importForm.picked.length === 0} onClick={applyImport}>{t.sceneImportGo(importForm.picked.length)}</button>
                        </>
                      )}
                      {importForm.done && <p className="dossier-message" role="status">{importForm.done}</p>}
                      <div className="script-scene-manage-buttons">
                        {importForm.lastImport && <button type="button" className="cancel-button" disabled={importForm.busy} onClick={undoImport}>{t.sceneImportUndo}</button>}
                        <button type="button" className="cancel-button" onClick={() => setImportForm(null)} disabled={importForm.busy}>{t.sceneNewCancelButton}</button>
                      </div>
                    </div>
                  ) : multiForm ? (
                    <div className="script-scene-form script-multi-form">
                      <p className="script-tools-heading">{t.sceneMultiTitle}</p>
                      <p className="script-tools-editing-note">{t.sceneMultiHint}</p>
                      <textarea rows={10} value={multiForm.text} placeholder={t.sceneMultiPlaceholder} disabled={Boolean(multiProgress)} onChange={(event) => setMultiForm({ ...multiForm, text: event.target.value })} />
                      <label>
                        {t.sceneMultiWhereLabel}
                        <select value={multiForm.where} disabled={Boolean(multiProgress)} onChange={(event) => setMultiForm({ ...multiForm, where: event.target.value })}>
                          {Object.entries(t.sceneMultiWhere).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                      <p className="script-tools-editing-note">{multiProgress ? (multiProgress.step === 'planning' ? t.sceneMultiPlanning : t.sceneMultiWorking(multiProgress.index, multiProgress.total)) : t.sceneMultiCount(splitSceneContexts(multiForm.text).length)}</p>
                      <div className="script-scene-form-actions">
                        <button type="button" className="choose-button" onClick={createMultipleScenes} disabled={Boolean(multiProgress) || splitSceneContexts(multiForm.text).length === 0}>
                          {t.sceneMultiGo(splitSceneContexts(multiForm.text).length)}
                        </button>
                        <button type="button" className="cancel-button" onClick={() => setMultiForm(null)} disabled={Boolean(multiProgress)}>
                          {t.sceneNewCancelButton}
                        </button>
                      </div>
                    </div>
                  ) : sceneForm ? (
                    <form className="script-scene-form" onSubmit={(event) => { event.preventDefault(); submitNewScene(true) }}>
                      <p className="script-tools-heading">{t.sceneNewTitle(sceneForm.position + 1)}</p>
                      <label>
                        {t.sceneNewIntExtLabel}
                        <select value={sceneForm.intExt} onChange={(event) => setSceneForm({ ...sceneForm, intExt: event.target.value })}>
                          <option value="INT">{t.sceneNewInt}</option>
                          <option value="EXT">{t.sceneNewExt}</option>
                        </select>
                      </label>
                      <label>
                        {t.sceneNewLocationLabel}
                        <input type="text" value={sceneForm.location} placeholder={t.sceneNewLocationPlaceholder} onChange={(event) => setSceneForm({ ...sceneForm, location: event.target.value })} />
                      </label>
                      <label>
                        {t.sceneNewTimeLabel}
                        <select value={sceneForm.timeOfDay} onChange={(event) => setSceneForm({ ...sceneForm, timeOfDay: event.target.value })}>
                          {Object.entries(t.sceneNewTimeOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                      <label>
                        {t.sceneNewWhatLabel}
                        <textarea rows={3} value={sceneForm.oneLiner} placeholder={t.sceneNewWhatPlaceholder} onChange={(event) => setSceneForm({ ...sceneForm, oneLiner: event.target.value })} />
                      </label>
                      <label>
                        {t.sceneNewMinutesLabel}
                        <input type="number" min="0.5" max="15" step="0.5" value={sceneForm.estimatedMinutes} onChange={(event) => setSceneForm({ ...sceneForm, estimatedMinutes: event.target.value })} />
                      </label>
                      <div className="script-scene-form-actions">
                        <button type="submit" className="choose-button" disabled={isChangingScenes || !sceneForm.location.trim() || !sceneForm.oneLiner.trim()}>
                          {isChangingScenes ? t.sceneNewSavingLabel : t.sceneNewWriteAiButton}
                        </button>
                        <button type="button" className="cancel-button" onClick={() => submitNewScene(false)} disabled={isChangingScenes || !sceneForm.location.trim() || !sceneForm.oneLiner.trim()}>
                          {t.sceneNewBlankButton}
                        </button>
                        <button type="button" className="cancel-button" onClick={() => setSceneForm(null)} disabled={isChangingScenes}>
                          {t.sceneNewCancelButton}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="script-scene-manage-buttons">
                      <button type="button" className="cancel-button" onClick={() => openSceneForm(sceneIndex)} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                        {t.sceneAddBeforeButton}
                      </button>
                      <button type="button" className="cancel-button" onClick={() => openSceneForm(sceneIndex + 1)} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                        {t.sceneAddAfterButton}
                      </button>
                      <button type="button" className="cancel-button" onClick={() => setMultiForm({ text: '', where: 'after' })} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                        {t.sceneMultiButton}
                      </button>
                      <button type="button" className="cancel-button" onClick={() => setRenameForm({ from: '', to: '', found: null, done: null })} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                        {t.sceneRenameButton}
                      </button>
                      {/* admin only: the screenplay writer's login (the only one with onProgress) has no access to this */}
                      {!onProgress && (
                        <button type="button" className="cancel-button" onClick={() => setNamesOpen(true)} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                          {t.sceneNamesButton}
                        </button>
                      )}
                      {!onProgress && Array.isArray(sceneList.episodeScenes) && (
                        <button type="button" className="cancel-button" onClick={openImportForm} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes}>
                          {t.sceneImportButton}
                        </button>
                      )}
                      <button type="button" className="cancel-button script-scene-delete-button" onClick={deleteSelectedScene} disabled={Boolean(editing) || isAiWriting || isChecking || isChangingScenes || scenes.length < 2}>
                        {t.sceneDeleteButton}
                      </button>
                    </div>
                  )}
                  {sceneChangeError && <p className="error-text">{sceneChangeError}</p>}
                  {scenesMoved && !sceneForm && <p className="script-tools-editing-note">{t.sceneNewNoteAfterChange}</p>}
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
  )

  return (
    <div className="movie-screenplay">
      {breakdownStale && <p className="feedback-note movie-breakdown-stale-note">{t.movieBreakdownStaleNote}</p>}

      {editMode ? createPortal(screenplayCard, document.body) : screenplayCard}

      {editing && editing.key === selectedKey && createPortal(
        <div className="script-toolbar-mobile">
          <ScriptToolbar compact editorRef={editorRef} activeType={activeLineType} lang={t.scriptToolbarLang} onSave={submitEdit} onCancel={() => setEditing(null)} saving={false} dirty={Boolean(editing.dirty)} />
        </div>,
        document.body
      )}
      {ctxMenu && createPortal(
        <ul className="scene-ctx-menu" role="menu" style={{ left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 270)), top: Math.max(8, Math.min(ctxMenu.y, window.innerHeight - 380)) }} onClick={(e) => e.stopPropagation()}>
          {[
            ['edit', t.sceneMenuEdit, !draftOf(ctxMenu.index)],
            ['heading', t.sceneMenuHeading, false],
            ['before', t.sceneAddBeforeButton, false],
            ['after', t.sceneAddAfterButton, false],
            ['duplicate', t.sceneMenuDuplicate, false],
            ['up', t.sceneMenuUp, ctxMenu.index === 0],
            ['down', t.sceneMenuDown, ctxMenu.index === scenes.length - 1],
            ['delete', t.sceneMenuDelete, scenes.length <= 1],
          ].map(([action, label, disabled]) => (
            <li key={action} role="none"><button type="button" role="menuitem" className={action === 'delete' ? 'is-danger' : ''} disabled={disabled || isChangingScenes} onClick={() => runMenu(action, ctxMenu.index)}>{label}</button></li>
          ))}
        </ul>,
        document.body
      )}

      {screenplay && scene && (
        <VoiceWriterButton
          key={`${sceneList.id}-${group.episodeIndex}`}
          t={t}
          sceneListId={sceneList.id}
          episodeIndex={group.episodeIndex}
          sceneIndex={sceneIndex}
          sceneNumber={numberOf(scene, sceneIndex)}
          blockedNote={isAiWriting || isChecking || isChangingScenes ? t.voiceBlockedWhileBusy : null}
          editDraft={editing && editing.key === keyOf(sceneIndex) ? () => ({
            elements: editing.elements,
            cursorAfter: editCursorRef.current === null ? editing.elements.length : editCursorRef.current + 1,
          }) : null}
          onDraftLines={insertVoiceLines}
          onSceneActions={runAgentSceneActions}
          onScenesChanged={() => onReloadScenes?.()}
          onSceneListChanged={(content) => onSceneListChanged?.(content)}
          onAdded={(data) => {
            setEditFixes(null)
            onSceneSaved?.(keyOf(sceneIndex), data)
          }}
        />
      )}

      {createPortal(
        <div className={`script-letterbox-layer${isAiWriting ? ' is-ai-writing' : ''}`} aria-hidden="true">
          <div className="script-letterbox script-letterbox-top" />
          <div className="script-letterbox script-letterbox-bottom">
            <span className="script-letterbox-label">{t.scriptAiWritingLabel}</span>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

function SceneListView({ sceneList, episodes, t, language, screenplay }) {
  if (!sceneList) return null

  if (sceneList.episodeScenes) {
    return (
      <div className="scene-list">
        {sceneList.episodeScenes.map((episodeScene, index) => (
          <div key={index} className="episode-structure-card">
            <strong>
              {t.episodeLabel} {index + 1}
              {episodes?.[index] ? `: ${episodes[index].title[language]}` : ''}
            </strong>
            <RuntimeSummary total={episodeScene.totalEstimatedMinutes} target={episodeScene.targetMinutes} t={t} />
            <SceneRows
              scenes={episodeScene.scenes}
              t={t}
              language={language}
              episodeIndex={index}
              screenplay={screenplay}
            />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="scene-list">
      <RuntimeSummary total={sceneList.totalEstimatedMinutes} target={sceneList.targetMinutes} t={t} />
      <SceneRows scenes={sceneList.scenes} t={t} language={language} episodeIndex={null} screenplay={screenplay} />
    </div>
  )
}

function CrewMemberEditForm({ member, onSave, onCancel, isSaving, t, showRole }) {
  const [editName, setEditName] = useState(member.name)
  const [editRole, setEditRole] = useState(member.role ?? '')
  const [editContactNumber, setEditContactNumber] = useState(member.contactNumber ?? '')
  const [editPhotoFile, setEditPhotoFile] = useState(null)
  const [isCameraOpen, setIsCameraOpen] = useState(false)

  return (
    <div className="crew-member-card crew-member-card-editing">
      {editPhotoFile ? (
        <img className="crew-member-photo" src={URL.createObjectURL(editPhotoFile)} alt={editName} />
      ) : member.photoUrl ? (
        <img className="crew-member-photo" src={member.photoUrl} alt={member.name} />
      ) : (
        <div className="crew-member-photo crew-member-photo-placeholder">{member.name.charAt(0).toUpperCase()}</div>
      )}
      <div className="crew-member-edit-fields">
        <MicInput placeholder={t.crewNameLabel} value={editName} onChange={(e) => setEditName(e.target.value)} />
        {showRole && (
          <MicInput placeholder={t.crewRoleLabel} value={editRole} onChange={(e) => setEditRole(e.target.value)} />
        )}
        <input type="tel" placeholder={t.crewContactLabel} value={editContactNumber} onChange={(e) => setEditContactNumber(e.target.value)} />
        <div className="photo-input-row">
          <input type="file" accept="image/*" onChange={(e) => setEditPhotoFile(e.target.files[0] ?? null)} />
          <button type="button" className="camera-trigger-button" onClick={() => setIsCameraOpen(true)} title={t.useCameraLabel}>
            {ICONS.camera}
          </button>
        </div>
      </div>
      <div className="crew-member-edit-actions">
        <button
          className="breakdown-action-button"
          disabled={isSaving || !editName.trim()}
          onClick={() => onSave({ name: editName, role: showRole ? editRole : undefined, contactNumber: editContactNumber, photoFile: editPhotoFile })}
        >
          {isSaving ? t.savingChangesLabel : t.saveChangesButton}
        </button>
        <button className="cancel-button" onClick={onCancel} disabled={isSaving}>
          {t.cancelEditButton}
        </button>
      </div>
      {isCameraOpen && (
        <CameraCaptureModal
          t={t}
          onCapture={(file) => {
            setEditPhotoFile(file)
            setIsCameraOpen(false)
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}
    </div>
  )
}

function CrewSection({ category, heading, members, characterOptions, onAdd, onUpdate, onDelete, isAdding, deletingId, updatingId, t, BACKEND_URL, canEdit }) {
  const [characterName, setCharacterName] = useState(characterOptions?.[0] ?? '')
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [contactNumber, setContactNumber] = useState('')
  const [photoFile, setPhotoFile] = useState(null)
  const [editingMemberId, setEditingMemberId] = useState(null)
  const [isExpanded, setIsExpanded] = useState(false)
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const fileInputRef = useRef(null)

  // characterOptions shrinks as characters get cast (from here or from the
  // inline Script Breakdown widget, same underlying data) — keep the
  // selected value valid instead of silently pointing at an option that
  // just disappeared.
  useEffect(() => {
    if (characterOptions && !characterOptions.includes(characterName)) {
      setCharacterName(characterOptions[0] ?? '')
    }
  }, [characterOptions])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!name.trim()) return
    await onAdd(category, { characterName: characterOptions ? characterName : null, name, role, contactNumber, photoFile })
    setName('')
    setRole('')
    setContactNumber('')
    setPhotoFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <div className="breakdown-category">
      <div className="breakdown-category-header">
        <button className="breakdown-item-toggle" onClick={() => setIsExpanded(!isExpanded)}>
          <span className={isExpanded ? 'breakdown-item-chevron expanded' : 'breakdown-item-chevron'}>▸</span>
          <h4>
            {heading} <span className="breakdown-item-meta">({members.length})</span>
          </h4>
        </button>
      </div>

      {!isExpanded ? null : (
        <>
          {members.length === 0 && <p className="sidebar-section-note">{t.noCrewMembersYet}</p>}

          <div className="crew-member-grid">
            {members.map((member) =>
              editingMemberId === member.id ? (
                <CrewMemberEditForm
                  key={member.id}
                  member={member}
                  t={t}
                  showRole={!characterOptions}
                  isSaving={updatingId === member.id}
                  onCancel={() => setEditingMemberId(null)}
                  onSave={async (updates) => {
                    await onUpdate(member.id, updates)
                    setEditingMemberId(null)
                  }}
                />
              ) : (
                <div key={member.id} className="crew-member-card">
                  {member.photoUrl ? (
                    <img className="crew-member-photo" src={member.photoUrl} alt={member.name} />
                  ) : (
                    <div className="crew-member-photo crew-member-photo-placeholder">{member.name.charAt(0).toUpperCase()}</div>
                  )}
                  <div className="crew-member-details">
                    <strong>{member.name}</strong>
                    {member.characterName && <span className="breakdown-item-meta"> — {member.characterName}</span>}
                    {member.role && <p>{member.role}</p>}
                    {member.contactNumber && <p>{member.contactNumber}</p>}
                  </div>
                  {canEdit && (
                    <div className="crew-member-card-actions">
                      <button className="breakdown-action-button" onClick={() => setEditingMemberId(member.id)}>
                        {t.modifyCrewMemberButton}
                      </button>
                      <button
                        className="breakdown-action-button crew-member-remove"
                        onClick={() => onDelete(member.id)}
                        disabled={deletingId === member.id}
                      >
                        {t.removeCrewMemberButton}
                      </button>
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          {!canEdit ? null : characterOptions?.length === 0 ? (
            <p className="runtime-summary">{t.allCharactersCastNotice}</p>
          ) : (
            <form className="crew-add-form" onSubmit={handleSubmit}>
              {characterOptions && (
                <select value={characterName} onChange={(e) => setCharacterName(e.target.value)}>
                  {characterOptions.map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              )}
              <MicInput placeholder={t.crewNameLabel} value={name} onChange={(e) => setName(e.target.value)} />
              {!characterOptions && (
                <MicInput placeholder={t.crewRoleLabel} value={role} onChange={(e) => setRole(e.target.value)} />
              )}
              <input type="tel" placeholder={t.crewContactLabel} value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} />
              <input
                type="file"
                accept="image/*"
                ref={fileInputRef}
                onChange={(e) => setPhotoFile(e.target.files[0] ?? null)}
              />
              <button
                type="button"
                className="camera-trigger-button"
                onClick={() => setIsCameraOpen(true)}
                title={t.useCameraLabel}
              >
                {ICONS.camera}
              </button>
              {photoFile && <span className="photo-file-selected-note">{photoFile.name}</span>}
              <button className="breakdown-action-button" type="submit" disabled={isAdding || !name.trim()}>
                {t.addCrewMemberButton}
              </button>
            </form>
          )}
        </>
      )}
      {isCameraOpen && (
        <CameraCaptureModal
          t={t}
          onCapture={(file) => {
            setPhotoFile(file)
            setIsCameraOpen(false)
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}
    </div>
  )
}

// A live camera capture, used everywhere a photo can be attached (chat,
// adding cast/location/crew, editing an existing member's photo) as an
// alternative to picking a file. Requests { facingMode: { ideal:
// 'environment' } } — on a phone with a back camera that opens the back
// camera directly (no gallery/roll detour); on a laptop with only one
// (front-facing) camera the "ideal" constraint is simply unsatisfiable so
// the browser falls back to that camera instead of failing. No manual
// desktop-vs-mobile detection needed. The captured frame becomes a plain
// File, used exactly like a normal file-picker selection downstream.
// multiple=false (the default, used when adding a single cast/location/crew
// photo): capturing immediately hands that one file back via onCapture and
// the caller closes the modal. multiple=true (the chat box, for a
// multi-page handwritten note like several pages of a Day 2 schedule):
// each capture is added to a running batch shown as removable thumbnails
// right in the modal — the camera stays live so the AD can keep
// photographing page after page — and onCapture is only called once, with
// the whole batch array, when they click Done.
function CameraCaptureModal({ t, onCapture, onClose, multiple = false }) {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const [error, setError] = useState(null)
  const [isReady, setIsReady] = useState(false)
  const [capturedFiles, setCapturedFiles] = useState([])

  useEffect(() => {
    let cancelled = false
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t.cameraNotAvailableError)
      return undefined
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
        setIsReady(true)
      })
      .catch(() => {
        if (!cancelled) setError(t.cameraAccessError)
      })
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((track) => track.stop())
    }
  }, [t])

  function handleCaptureClick() {
    const video = videoRef.current
    if (!video) return
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(
      (blob) => {
        if (!blob) return
        const file = new File([blob], `capture-${Date.now()}.jpg`, { type: 'image/jpeg' })
        if (multiple) {
          setCapturedFiles((prev) => [...prev, file])
        } else {
          onCapture(file)
        }
      },
      'image/jpeg',
      0.92
    )
  }

  function handleRemoveCapturedClick(index) {
    setCapturedFiles((prev) => prev.filter((_, i) => i !== index))
  }

  return (
    <div className="camera-modal-overlay" onClick={onClose}>
      <div className="camera-modal" onClick={(e) => e.stopPropagation()}>
        <div className="camera-modal-header">
          <strong>{t.cameraModalHeading}</strong>
          <button className="changes-chat-close" onClick={onClose} type="button">
            ✕
          </button>
        </div>
        {error ? (
          <p className="feedback-note">{error}</p>
        ) : (
          <video ref={videoRef} autoPlay playsInline muted className="camera-modal-video" />
        )}
        {multiple && capturedFiles.length > 0 && (
          <div className="camera-modal-captured-list">
            {capturedFiles.map((file, i) => (
              <div className="camera-modal-captured-thumb" key={i}>
                <img src={URL.createObjectURL(file)} alt="" />
                <button onClick={() => handleRemoveCapturedClick(i)} type="button" title={t.removeCostumeSetButton}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="camera-modal-controls">
          <button className="choose-button" onClick={handleCaptureClick} disabled={!isReady} type="button">
            {multiple && capturedFiles.length > 0 ? t.captureAnotherButtonLabel : t.captureButtonLabel}
          </button>
          {multiple && (
            <button
              className="choose-button"
              onClick={() => onCapture(capturedFiles)}
              disabled={capturedFiles.length === 0}
              type="button"
            >
              {t.doneCapturingButtonLabel} {capturedFiles.length > 0 ? `(${capturedFiles.length})` : ''}
            </button>
          )}
          <button className="cancel-button" onClick={onClose} type="button">
            {t.cancelEditButton}
          </button>
        </div>
      </div>
    </div>
  )
}

// A single "Download" link that, on click, pops up a small PDF/Excel
// choice instead of downloading immediately — every export in the app used
// to be a bare link straight to one format; this replaces that with one
// consistent choice point wherever a download is offered.
// Admin-only panel under the format badge: change the length in place, or
// switch film <-> series (which makes a separate copy project instead).
// After a length-only change it offers "Re-plan from …" buttons so the
// admin chooses which stage the AI rebuilds to fit the new length.
function FormatEditor({ t, format, projectTitle, stages, onSave, onReplan }) {
  const [isOpen, setIsOpen] = useState(false)
  const [draft, setDraft] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState(null)
  const [justUpdated, setJustUpdated] = useState(false)

  function open() {
    setDraft({
      type: format?.type ?? 'film',
      runtimeMinutes: format?.runtimeMinutes ?? 120,
      episodeCount: format?.episodeCount ?? 8,
      episodeMinutes: format?.episodeMinutes ?? (format?.type === 'vertical' ? 2 : 25),
    })
    setError(null)
    setJustUpdated(false)
    setIsOpen(true)
  }

  const oldType = format?.type ?? 'film'
  const makesCopy = draft && (draft.type !== oldType || (draft.type !== 'film' && Number(draft.episodeCount) !== Number(format?.episodeCount)))
  const suffix = draft && { film: 'Film', series: 'Series', vertical: 'Vertical' }[draft.type]

  async function save() {
    const next = draft.type === 'film'
      ? { type: 'film', runtimeMinutes: Number(draft.runtimeMinutes) }
      : { type: draft.type, episodeCount: Number(draft.episodeCount), episodeMinutes: Number(draft.episodeMinutes) }
    const valid = next.type === 'film'
      ? next.runtimeMinutes >= 5 && next.runtimeMinutes <= 400
      : next.episodeCount >= 1 && next.episodeCount <= 200 && next.episodeMinutes >= 0.5 && next.episodeMinutes <= 120
    if (!valid) {
      setError(t.formatInvalid)
      return
    }
    if (makesCopy && !window.confirm(t.formatCopyConfirm(`${projectTitle} — ${suffix}`))) return
    setIsSaving(true)
    setError(null)
    const result = await onSave(next)
    setIsSaving(false)
    if (result?.error) {
      setError(result.error)
      return
    }
    setIsOpen(false)
    if (result?.mode === 'updated' && stages.some((stage) => stage.available)) setJustUpdated(true)
  }

  function replan(stage) {
    if (!window.confirm(t.formatReplanConfirm)) return
    setJustUpdated(false)
    onReplan(stage)
  }

  return (
    <div className="format-editor">
      {!isOpen && (
        <button type="button" className="format-change-button" onClick={open}>{t.formatChangeButton}</button>
      )}

      {isOpen && draft && (
        <div className="format-editor-panel">
          <h4>{t.formatEditorHeading}</h4>
          <p className="format-editor-intro">{t.formatEditorIntro}</p>
          <div className="format-type-row">
            {['film', 'series', 'vertical'].map((type) => (
              <button
                key={type}
                type="button"
                className={`format-type-button${draft.type === type ? ' is-selected' : ''}`}
                onClick={() => setDraft({ ...draft, type, episodeMinutes: type === 'vertical' && draft.type !== 'vertical' ? 2 : draft.episodeMinutes })}
                disabled={isSaving}
              >
                {{ film: t.formatTypeFilm, series: t.formatTypeSeries, vertical: t.formatTypeVertical }[type]}
              </button>
            ))}
          </div>
          {draft.type === 'film' ? (
            <label className="format-number-field">
              {t.formatRuntimeLabel}
              <input type="number" min="5" max="400" value={draft.runtimeMinutes} disabled={isSaving}
                onChange={(e) => setDraft({ ...draft, runtimeMinutes: e.target.value })} />
            </label>
          ) : (
            <div className="format-number-row">
              <label className="format-number-field">
                {t.formatEpisodeCountLabel}
                <input type="number" min="1" max="200" value={draft.episodeCount} disabled={isSaving}
                  onChange={(e) => setDraft({ ...draft, episodeCount: e.target.value })} />
              </label>
              <label className="format-number-field">
                {t.formatEpisodeMinutesLabel}
                <input type="number" min="0.5" max="120" step="0.5" value={draft.episodeMinutes} disabled={isSaving}
                  onChange={(e) => setDraft({ ...draft, episodeMinutes: e.target.value })} />
              </label>
            </div>
          )}
          {error && <p className="error-message">{error}</p>}
          {isSaving && makesCopy && <p className="format-editor-intro">{t.formatCopying}</p>}
          <div className="approval-buttons">
            <button type="button" className="approve-button" onClick={save} disabled={isSaving}>
              {isSaving ? t.formatSaving : makesCopy ? t.formatMakeCopyButton : t.formatSaveButton}
            </button>
            <button type="button" className="cancel-button" onClick={() => setIsOpen(false)} disabled={isSaving}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}

      {justUpdated && (
        <div className="format-editor-panel">
          <p className="format-editor-intro">{t.formatUpdatedNote}</p>
          <div className="approval-buttons">
            {stages.filter((stage) => stage.available).map((stage) => (
              <button key={stage.key} type="button" className="approve-button" onClick={() => replan(stage.key)}>
                {stage.label}
              </button>
            ))}
            <button type="button" className="cancel-button" onClick={() => setJustUpdated(false)}>
              {t.formatReplanLater}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function DownloadChoiceButton({ t, label, pdfUrl, excelUrl, className = 'breakdown-pdf-link', title, pdfLabel, excelLabel }) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef(null)

  useEffect(() => {
    if (!isOpen) return
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])

  return (
    <div className="download-choice" ref={containerRef}>
      <button type="button" className={`${className} download-choice-trigger`} onClick={() => setIsOpen((open) => !open)} title={title}>
        {label}
      </button>
      {isOpen && (
        <div className="download-choice-menu">
          <a className="download-choice-option" href={pdfUrl} onClick={() => setIsOpen(false)}>
            {pdfLabel ?? t.downloadFormatPdf}
          </a>
          <a className="download-choice-option" href={excelUrl} onClick={() => setIsOpen(false)}>
            {excelLabel ?? t.downloadFormatExcel}
          </a>
        </div>
      )}
    </div>
  )
}

// The on-set digital clapboard — a true full-screen white slate modeled on
// a real acrylic clapboard (banner where the colored clapper-stick would
// be, then SCENE/SHOT/TAKE, then DATE/DAY-NIGHT), not an embedded page
// section. Tapping CLAP plays a short beep (a real slate's audio "sync
// mark" — the beep and the visual clap both need to be sharp and instant,
// which is why this uses the Web Audio API directly rather than an audio
// file: zero load latency, and no asset to ship) and logs the clap to the
// server. The scene field is a hybrid — pick one of today's scheduled
// scenes from the dropdown, or just type a scene number by hand.
function ClapboardFullScreen({ t, BACKEND_URL, conceptId, sceneListId, sceneOptions, onClose, bannerUrl, onBannerUpdated, canEditProduction }) {
  const [isUploadingBanner, setIsUploadingBanner] = useState(false)
  const bannerFileInputRef = useRef(null)

  async function handleBannerFileChange(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setIsUploadingBanner(true)
    try {
      const formData = new FormData()
      formData.append('banner', file)
      const response = await fetch(`${BACKEND_URL}/api/concept/${conceptId}/clapboard-banner`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()
      if (response.ok) onBannerUpdated?.(data.clapboardBannerUrl)
    } catch {
      // Silently ignored — the banner just stays as it was; the AD can retry.
    }
    setIsUploadingBanner(false)
  }

  const [sceneNumber, setSceneNumber] = useState('')
  const [shotNumber, setShotNumber] = useState('1')
  const [takeNumber, setTakeNumber] = useState(1)
  const [dayNight, setDayNight] = useState('DAY')
  // Day/Month/Year as separate fields, not a native <input type="date"> —
  // that control displays in whatever order the browser's locale prefers
  // (which is why this showed up as MM/DD for the AD), and there's no
  // cross-browser way to force it to a specific order. Split fields give
  // total control over DD/MM/YYYY everywhere.
  const today = new Date()
  const [dateDay, setDateDay] = useState(String(today.getDate()).padStart(2, '0'))
  const [dateMonth, setDateMonth] = useState(String(today.getMonth() + 1).padStart(2, '0'))
  const [dateYear, setDateYear] = useState(String(today.getFullYear()))
  const [isClapping, setIsClapping] = useState(false)
  const [history, setHistory] = useState([])
  const [isLoadingHistory, setIsLoadingHistory] = useState(true)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const [logError, setLogError] = useState(null)
  const [isForcedLandscape, setIsForcedLandscape] = useState(false)
  const [isTimecodeRunning, setIsTimecodeRunning] = useState(false)
  const [timecodeStartedAt, setTimecodeStartedAt] = useState(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const audioContextRef = useRef(null)
  const containerRef = useRef(null)

  // Tap Shoot to start the timecode running, tap again to stop it — the
  // interval only exists while isTimecodeRunning is true, so stopping just
  // freezes elapsedMs at whatever it last read instead of resetting it.
  useEffect(() => {
    if (!isTimecodeRunning) return
    const interval = setInterval(() => setElapsedMs(Date.now() - timecodeStartedAt), 30)
    return () => clearInterval(interval)
  }, [isTimecodeRunning, timecodeStartedAt])

  // The real Fullscreen + Orientation Lock APIs are unreliable on mobile —
  // iOS Safari doesn't support element-level requestFullscreen at all, and
  // orientation lock only works inside an actual fullscreen context on a
  // handful of Android browsers. So expand does two things: attempts the
  // real API as a bonus (hides browser chrome where it's actually
  // supported), and ALSO applies a pure-CSS 90° rotation that fills the
  // screen with the landscape layout regardless of whether either API
  // worked — this part always works, on every mobile browser, since it's
  // just a transform, not a browser feature that can be missing.
  async function handleExpandClick() {
    if (isForcedLandscape) {
      setIsForcedLandscape(false)
      if (document.fullscreenElement) {
        try { await document.exitFullscreen?.() } catch { /* ignore */ }
      }
      return
    }
    setIsForcedLandscape(true)
    try {
      await containerRef.current?.requestFullscreen?.()
      if (screen.orientation?.lock) {
        screen.orientation.lock('landscape').catch(() => {})
      }
    } catch {
      // Real fullscreen denied/unsupported — the CSS rotation still applies.
    }
  }

  useEffect(() => {
    function handleFullscreenChange() {
      // The system back gesture / browser's own fullscreen-exit control can
      // leave fullscreen without going through handleExpandClick — drop the
      // forced rotation too so the two states can't get out of sync.
      if (!document.fullscreenElement) setIsForcedLandscape(false)
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      if (document.fullscreenElement) document.exitFullscreen?.()
      if (screen.orientation?.unlock) screen.orientation.unlock()
    }
  }, [])

  // If the AD physically rotates the phone into real landscape while the
  // forced CSS rotation is active, drop the forced rotation so the two
  // don't fight each other and turn the content sideways again.
  useEffect(() => {
    if (!isForcedLandscape) return
    const query = window.matchMedia('(orientation: landscape)')
    function handleChange(e) { if (e.matches) setIsForcedLandscape(false) }
    query.addEventListener('change', handleChange)
    return () => query.removeEventListener('change', handleChange)
  }, [isForcedLandscape])

  useEffect(() => {
    let cancelled = false
    async function loadHistory() {
      setIsLoadingHistory(true)
      try {
        const res = await fetch(`${BACKEND_URL}/api/clapboard/${sceneListId}/log`, { credentials: 'include' })
        if (res.ok && !cancelled) setHistory(await res.json())
      } catch {
        // Silent — the log is a nice-to-have review list, not core to using the slate.
      } finally {
        if (!cancelled) setIsLoadingHistory(false)
      }
    }
    loadHistory()
    return () => { cancelled = true }
  }, [BACKEND_URL, sceneListId])

  useEffect(() => {
    function handleEscape(e) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [onClose])

  function playBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      if (!audioContextRef.current) audioContextRef.current = new AudioCtx()
      const ctx = audioContextRef.current
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = 'square'
      oscillator.frequency.value = 1000
      gain.gain.setValueAtTime(0.5, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18)
      oscillator.connect(gain)
      gain.connect(ctx.destination)
      oscillator.start()
      oscillator.stop(ctx.currentTime + 0.18)
    } catch {
      // Some browsers block audio until a user gesture has happened at all —
      // the clap itself still logs and animates even if the beep can't play.
    }
  }

  async function handleClapClick() {
    // First tap: clap (beep + log) and start the timecode running.
    // Second tap: just stop it where it is — no new clap, no reset.
    if (isTimecodeRunning) {
      setIsTimecodeRunning(false)
      return
    }

    playBeep()
    setIsClapping(true)
    setTimeout(() => setIsClapping(false), 220)
    setTimecodeStartedAt(Date.now())
    setElapsedMs(0)
    setIsTimecodeRunning(true)

    try {
      const res = await fetch(`${BACKEND_URL}/api/clapboard/${sceneListId}/log`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneNumber, shotNumber, takeNumber, dayNight, date: `${dateYear}-${dateMonth}-${dateDay}` }),
      })
      if (res.ok) {
        const saved = await res.json()
        setHistory((h) => [saved, ...h])
        setTakeNumber((n) => n + 1)
        setLogError(null)
      } else {
        setLogError(t.clapboardLogError)
      }
    } catch {
      setLogError(t.clapboardLogError)
    }
  }

  function formatTimecode(ms) {
    const totalCentiseconds = Math.floor(ms / 10)
    const centiseconds = totalCentiseconds % 100
    const totalSeconds = Math.floor(totalCentiseconds / 100)
    const seconds = totalSeconds % 60
    const minutes = Math.floor(totalSeconds / 60)
    const pad = (n, len = 2) => String(n).padStart(len, '0')
    return `${pad(minutes)}:${pad(seconds)}.${pad(centiseconds)}`
  }

  function adjustShot(delta) {
    setShotNumber((current) => String(Math.max(1, (parseInt(current, 10) || 1) + delta)))
  }
  function adjustTake(delta) {
    setTakeNumber((current) => Math.max(1, current + delta))
  }

  return (
    <div className={isForcedLandscape ? 'clapboard-fullscreen force-landscape' : 'clapboard-fullscreen'} ref={containerRef}>
      <button type="button" className="clapboard-close-button" onClick={onClose} aria-label="Close">✕</button>
      <button type="button" className="clapboard-history-toggle" onClick={() => setIsHistoryOpen((o) => !o)}>
        {t.clapboardHistoryHeading}
      </button>
      <button type="button" className="clapboard-expand-button" onClick={handleExpandClick} aria-label="Expand">
        {isForcedLandscape ? '⤡' : '⤢'}
      </button>

      <div className={isClapping ? 'clapboard-board clapping' : 'clapboard-board'}>
        <div className="clapboard-board-left">
        <div className="clapboard-banner-wrap">
          {bannerUrl ? (
            <img src={bannerUrl} alt="" className="clapboard-banner" />
          ) : (
            <div className="clapboard-banner-placeholder">{t.clapboardNoBannerLabel}</div>
          )}
          {canEditProduction && (
            <>
              <button
                type="button"
                className="clapboard-banner-edit-button"
                onClick={() => bannerFileInputRef.current?.click()}
                disabled={isUploadingBanner}
              >
                {isUploadingBanner ? t.clapboardUploadingBannerLabel : t.clapboardChangeBannerButton}
              </button>
              <input
                ref={bannerFileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleBannerFileChange}
              />
            </>
          )}
        </div>

        <div className="clapboard-table">
          <div className="clapboard-table-row clapboard-table-header">
            <div>{t.clapboardSceneLabel.toUpperCase()} NO.</div>
            <div>{t.clapboardShotLabel.toUpperCase()} NO.</div>
            <div>{t.clapboardTakeLabel.toUpperCase()} NO.</div>
          </div>
          <div className="clapboard-table-row clapboard-table-values">
            <div className="clapboard-scene-cell">
              {sceneOptions.length > 0 && (
                <select
                  className="clapboard-scene-select"
                  value=""
                  onChange={(e) => { if (e.target.value) setSceneNumber(e.target.value) }}
                >
                  <option value="">{t.clapboardPickFromSchedule}</option>
                  {sceneOptions.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              )}
              <input
                type="text"
                className="clapboard-cell-input"
                value={sceneNumber}
                onChange={(e) => setSceneNumber(e.target.value)}
                placeholder={t.clapboardSceneManualPlaceholder}
              />
            </div>
            <div className="clapboard-counter-row">
              <button type="button" onClick={() => adjustShot(-1)}>−</button>
              <input className="clapboard-cell-input" value={shotNumber} onChange={(e) => setShotNumber(e.target.value)} />
              <button type="button" onClick={() => adjustShot(1)}>+</button>
            </div>
            <div className="clapboard-counter-row">
              <button type="button" onClick={() => adjustTake(-1)}>−</button>
              <input className="clapboard-cell-input" value={takeNumber} onChange={(e) => setTakeNumber(parseInt(e.target.value, 10) || 1)} />
              <button type="button" onClick={() => adjustTake(1)}>+</button>
            </div>
          </div>
          <div className="clapboard-table-row clapboard-table-footer">
            <div className="clapboard-date-cell">
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                className="clapboard-cell-input clapboard-date-input"
                value={dateDay}
                onChange={(e) => setDateDay(e.target.value.replace(/\D/g, '').slice(0, 2))}
                placeholder="DD"
              />
              <span className="clapboard-date-sep">/</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={2}
                className="clapboard-cell-input clapboard-date-input"
                value={dateMonth}
                onChange={(e) => setDateMonth(e.target.value.replace(/\D/g, '').slice(0, 2))}
                placeholder="MM"
              />
              <span className="clapboard-date-sep">/</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                className="clapboard-cell-input clapboard-date-input clapboard-date-year"
                value={dateYear}
                onChange={(e) => setDateYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder={t.clapboardYearPlaceholder}
              />
            </div>
            <div className="clapboard-daynight-cell">
              <button type="button" className={dayNight === 'DAY' ? 'clapboard-daynight-button active' : 'clapboard-daynight-button'} onClick={() => setDayNight('DAY')}>DAY</button>
              <button type="button" className={dayNight === 'NIGHT' ? 'clapboard-daynight-button active' : 'clapboard-daynight-button'} onClick={() => setDayNight('NIGHT')}>NIGHT</button>
            </div>
            <div
              className={isTimecodeRunning ? 'clapboard-tap-zone running' : 'clapboard-tap-zone'}
              onClick={handleClapClick}
              role="button"
              tabIndex={0}
            >
              <div className="clapboard-timecode">{formatTimecode(elapsedMs)}</div>
              <div className="clapboard-tap-hint">{isTimecodeRunning ? t.clapboardTapHintStop : t.clapboardTapHintStart}</div>
            </div>
          </div>
        </div>
        </div>
        {logError && <p className="clapboard-error">{logError}</p>}
      </div>

      {isHistoryOpen && (
        <div className="clapboard-history-drawer">
          <h4>{t.clapboardHistoryHeading}</h4>
          {isLoadingHistory ? (
            <p className="clapboard-history-empty">{t.loadingLabel}</p>
          ) : history.length === 0 ? (
            <p className="clapboard-history-empty">{t.clapboardHistoryEmpty}</p>
          ) : (
            <ul className="clapboard-history-list">
              {history.map((entry) => (
                <li key={entry.id}>
                  <strong>{entry.sceneNumber || '—'}</strong>
                  {' · '}{t.clapboardShotLabel} {entry.shotNumber || '—'}
                  {' · '}{t.clapboardTakeLabel} {entry.takeNumber}
                  <span className="clapboard-history-time">{new Date(entry.createdAt).toLocaleTimeString()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const CHANGES_CHAT_TOGGLE_POSITION_STORAGE_KEY = 'filmmaking-app:changesChatTogglePosition'

// Same drag mechanics as FloatingAgentWidget's button above — the pen icon
// that opens the Changes chat is a floating button you can drag anywhere,
// not one nailed to a fixed screen corner. Position is a per-viewer
// localStorage convenience, same as the auto-pipeline widget's.
function useDraggableTogglePosition(storageKey, defaultPosition) {
  const [position, setPosition] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey)
      if (saved) return JSON.parse(saved)
    } catch {
      // ignore — fall through to default
    }
    return typeof defaultPosition === 'function' ? defaultPosition() : defaultPosition
  })
  const [isDragging, setIsDragging] = useState(false)
  const dragOffset = useRef({ x: 0, y: 0 })
  const dragStart = useRef({ x: 0, y: 0 })
  const hasDraggedRef = useRef(false)

  function handlePointerDown(e) {
    setIsDragging(true)
    hasDraggedRef.current = false
    dragStart.current = { x: e.clientX, y: e.clientY }
    dragOffset.current = { x: e.clientX - position.x, y: e.clientY - position.y }
  }

  useEffect(() => {
    if (!isDragging) return undefined

    function handleMove(e) {
      if (Math.abs(e.clientX - dragStart.current.x) > 5 || Math.abs(e.clientY - dragStart.current.y) > 5) {
        hasDraggedRef.current = true
      }
      setPosition({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
    }
    function handleUp() {
      setIsDragging(false)
      setPosition((current) => {
        try {
          localStorage.setItem(storageKey, JSON.stringify(current))
        } catch {
          // per-viewer convenience only — fine if it can't persist
        }
        return current
      })
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
  }, [isDragging, storageKey])

  return { position, handlePointerDown, hasDraggedRef }
}

// Web Speech API doesn't auto-detect which language is being spoken — one
// recognition session must be told a single language up front. So instead
// of guessing, the person picks English/Hindi/Odia once via the small
// dropdown next to the mic, and that choice is remembered (localStorage)
// as their default for next time.
const DICTATION_BCP47_BY_LANGUAGE = { en: 'en-IN', hi: 'hi-IN', or: 'or-IN' }

// Dictation for any text box — uses the browser's built-in Web Speech API
// (Chrome and Android's Chromium WebView both ship it, free, no API key,
// no server round-trip). Renders nothing if the browser doesn't support it
// (Safari/Firefox), rather than showing a mic that can't work. English and
// Hindi recognition are both reliable; Odia support varies by device/OS.
// Every 🎤 in the app. It records the person's voice and the AI writes down
// what they said — Odia, Hindi or English, or a mix — each in its own script,
// so there's no language to pick first. (dictationLanguage /
// onDictationLanguageChange are still passed by older call sites; unused.)
function MicButton({ t, onResult, className, wrapClassName, title, listeningTitle }) {
  const [phase, setPhase] = useState('idle') // idle | listening | transcribing
  const sessionRef = useRef(null)
  const buttonRef = useRef(null)

  useEffect(() => () => sessionRef.current?.cleanup(), [])

  if (typeof window === 'undefined' || !window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return null

  async function start() {
    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      window.alert(t.voiceMicBlocked)
      return
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((type) => window.MediaRecorder.isTypeSupported?.(type)) || ''
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks = []
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data)
    const audioContext = new (window.AudioContext || window.webkitAudioContext)()
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 512
    audioContext.createMediaStreamSource(stream).connect(analyser)
    const samples = new Uint8Array(analyser.fftSize)
    let frame = null
    const level = () => {
      analyser.getByteTimeDomainData(samples)
      let peak = 0
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128))
      buttonRef.current?.style.setProperty('--voice-level', Math.min(1, peak / 60).toFixed(2))
      frame = requestAnimationFrame(level)
    }
    level()
    const limit = setTimeout(stop, VOICE_MAX_SECONDS * 1000)
    const cleanup = () => {
      clearTimeout(limit)
      if (frame) cancelAnimationFrame(frame)
      stream.getTracks().forEach((track) => track.stop())
      audioContext.close().catch(() => {})
      buttonRef.current?.style.setProperty('--voice-level', '0')
    }
    sessionRef.current = { recorder, chunks, cleanup, mimeType: recorder.mimeType || mimeType || 'audio/webm' }
    recorder.start(250)
    setPhase('listening')
  }

  function stop() {
    const session = sessionRef.current
    if (!session || session.recorder.state === 'inactive') return
    session.recorder.onstop = async () => {
      session.cleanup()
      sessionRef.current = null
      const blob = new Blob(session.chunks, { type: session.mimeType })
      if (blob.size < 1500) {
        setPhase('idle')
        return
      }
      setPhase('transcribing')
      try {
        const audio = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
          reader.onerror = reject
          reader.readAsDataURL(blob)
        })
        const response = await fetch(`${BACKEND_URL}/api/transcribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio, mimeType: session.mimeType }),
        })
        const data = await response.json()
        if (response.ok && data.text) onResult(data.text)
        else if (!response.ok) window.alert(data.error || t.genericError)
      } catch {
        window.alert(t.genericError)
      }
      setPhase('idle')
    }
    session.recorder.stop()
  }

  return (
    <span className={wrapClassName}>
      <button
        ref={buttonRef}
        type="button"
        className={`${className}${phase === 'listening' ? ' mic-button-listening' : ''}${phase === 'transcribing' ? ' mic-button-transcribing' : ''}`}
        onClick={phase === 'idle' ? start : phase === 'listening' ? stop : undefined}
        disabled={phase === 'transcribing'}
        title={phase === 'listening' ? listeningTitle : phase === 'transcribing' ? t.micTranscribingTitle : title}
      >
        {ICONS.mic}
      </button>
    </span>
  )
}

// Drop-in replacements for a plain <input type="text"> / <textarea> that add
// a mic button in the corner — same value/onChange contract as the native
// element (onChange still receives a real change event with .target.value),
// so swapping one in doesn't require touching whatever the existing
// onChange handler does. dictationLanguage/onDictationLanguageChange/t are
// threaded down from the top-level App component via context so every one
// of these across the whole app shares one remembered language choice.
function MicInput({ value, onChange, className, wrapClassName, ...rest }) {
  const { t, dictationLanguage, onDictationLanguageChange } = useDictationContext()
  return (
    <span className={wrapClassName ? `mic-field-wrap ${wrapClassName}` : 'mic-field-wrap'}>
      <input
        type="text"
        className={className}
        value={value}
        onChange={onChange}
        {...rest}
      />
      <MicButton
        t={t}
        dictationLanguage={dictationLanguage}
        onDictationLanguageChange={onDictationLanguageChange}
        wrapClassName="mic-field-mic-wrap"
        className="mic-field-mic"
        title={t.micButtonTitle}
        listeningTitle={t.micButtonListeningTitle}
        onResult={(text) => onChange({ target: { value: value && value.trim() ? `${value.trim()} ${text}` : text } })}
      />
    </span>
  )
}

// AUTO PRODUCTION status: once the screenplay is locked, Adu plans production by himself (cinematic
// directions, shots, prompts, Blueprint). This strip says where he is, and offers "Run again" if he stopped.
function AutoProductionStatus({ backendUrl, projectId, onOpenStoryboard }) {
  const [job, setJob] = useState(null)
  const [again, setAgain] = useState(false)

  useEffect(() => {
    if (!projectId) return undefined
    let alive = true
    let timer = null
    async function poll() {
      try {
        const res = await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/auto-production`)
        const data = await res.json().catch(() => ({}))
        if (alive && res.ok) setJob(data.job)
        if (alive && (!data.job || data.job.status === 'running')) timer = setTimeout(poll, 5000)
        else if (alive && data.job.status === 'waiting_for_you') timer = setTimeout(poll, 8000)
      } catch {
        if (alive) timer = setTimeout(poll, 10000)
      }
    }
    poll()
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [backendUrl, projectId, again])

  async function cancelRun() {
    try { await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/auto-production/cancel`, { method: 'POST' }) } catch { /* the strip keeps polling */ }
  }

  async function runAgain() {
    try { await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/auto-production`, { method: 'POST' }) } catch { /* the strip keeps polling */ }
    setAgain((v) => !v)
  }

  if (!job) return null
  return (
    <div className={`auto-production-status is-${job.status}`} role="status">
      {job.status === 'running' && (
        <p className="floating-agent-stage-line">
          <span className="floating-agent-spinner" aria-hidden="true" />
          <span><strong>Adu is working</strong> — step {job.step ?? 1} of {job.steps ?? 1}: {job.label}{job.detail ? ` (${job.detail})` : ''}</span>
          <button type="button" className="cancel-button" onClick={cancelRun}>✖ Cancel</button>
        </p>
      )}
      {job.status === 'done' && <p>✅ {job.message || 'The production plan is ready.'}</p>}
      {job.status === 'cancelled' && <p>⏹ {job.message}</p>}
      {job.status === 'waiting_for_you' && (
        <>
          <p><strong>👉 Your turn:</strong> {job.message}</p>
          {onOpenStoryboard && <button type="button" className="choose-button" onClick={onOpenStoryboard}>Open the Storyboard Designer</button>}
        </>
      )}
      {(job.status === 'needs_attention' || job.status === 'failed') && (
        <>
          <p className="feedback-note">⚠️ {job.message}</p>
          <button type="button" className="choose-button" onClick={runAgain}>Run again</button>
        </>
      )}
      {job.warnings?.length > 0 && job.status !== 'running' && <p><small>{job.warnings.join(' ')}</small></p>}
    </div>
  )
}

// "Upload PDF instead": Adu reads the PDF's PAGES (not its garbled text layer),
// skips page numbers/headers, and puts the story text into the box for review.
// Also warns when the text already pasted looks garbled by a PDF copy.
// Waits for a background "Adu reads this PDF" job; returns its result or throws a plain message.
async function waitForPdfJob(backendUrl, jobId, onProgress) {
  const deadline = Date.now() + 45 * 60 * 1000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 4000))
    let job = null
    try {
      const res = await fetch(`${backendUrl}/api/story-from-pdf/${jobId}`)
      job = await res.json().catch(() => ({}))
      if (res.status === 404) throw new Error(job.error || 'This reading was lost. Please upload again.')
    } catch (pollError) {
      if (/lost|upload again/i.test(pollError.message)) throw pollError
      onProgress('Waiting for the connection…')
      continue
    }
    if (job.status === 'failed') throw new Error(job.error || 'Adu could not read this PDF.')
    if (job.status === 'done') return job.result
    onProgress(`${job.progress || 'Reading'}… (this takes a few minutes, you can wait here)`)
  }
  throw new Error('Reading took too long. Please try a smaller file.')
}

// AI MOVIES: "Import screenplay (PDF / Word)". A PDF is read page by page by Adu, a Word file is read
// at once; the text then goes to onText, which starts the project at its Screenplay stage.
function ScreenplayImportButton({ backendUrl, onText, disabled }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')

  async function handleFile(event) {
    const picked = [...(event.target.files ?? [])]
    event.target.value = ''
    // several files picked at once are the parts of ONE film: show them in order, so the order can be checked before reading
    if (picked.length > 1) { addActFiles(picked); setActsMode(true); return }
    const file = picked[0]
    if (!file) return
    setBusy(true)
    setError('')
    setNote('')
    setProgress('Uploading the file…')
    try {
      const body = new FormData()
      body.append('file', file)
      const res = await fetch(`${backendUrl}/api/ai-movie/import-screenplay-file`, { method: 'POST', body })
      const started = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(started.error || 'Could not upload the file.')
      let text = started.text
      if (started.jobId) {
        const result = await waitForPdfJob(backendUrl, started.jobId, setProgress)
        text = result.text
        setNote(result.summary || '')
        if (result.warnings?.length) setNote(`${result.summary || ''} Check: ${result.warnings.join(' ')}`)
      }
      setProgress('Setting up your project from the screenplay…')
      await onText(text)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div className="pdf-upload">
      <input ref={inputRef} type="file" accept=".pdf,.docx,.doc,.txt,.fdx,.fountain,application/pdf" onChange={handleFile} style={{ display: 'none' }} />
      <button type="button" className="choose-button" onClick={() => inputRef.current?.click()} disabled={busy || disabled}>
        {busy ? 'Adu is importing the screenplay…' : '📄 Import screenplay (PDF / Word) — start from the Screenplay stage'}
      </button>
      {busy && progress && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>{progress}</span></p>}
      {error && <p className="feedback-note">{error}</p>}
      {note && !busy && <p className="floating-agent-note">{note}</p>}
    </div>
  )
}

function looksGarbled(text) {
  const t = String(text || '')
  const indic = (t.match(/[\u0B00-\u0BFF\u0900-\u097F]/g) || []).length
  if (indic < 50) return false
  const boxes = (t.match(/[\u25CC\uFFFD]/g) || []).length
  const latin1 = (t.match(/[\u00B0-\u00FF]/g) || []).length
  const strayMarks = (t.match(/(?:^|\s)[\u0B3E-\u0B4D\u093E-\u094D]/gmu) || []).length
  return boxes > 3 || latin1 > 10 || strayMarks > 15
}

function PdfUploadButton({ backendUrl, text, onText, onImportScreenplay }) {
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState(null)

  async function handleFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (text && text.trim() && !window.confirm('Adu will read the PDF and replace what is in the box. Continue?')) return
    setBusy(true)
    setError('')
    setNote(null)
    setProgress('Uploading the PDF…')
    try {
      const body = new FormData()
      body.append('file', file)
      body.append('mode', 'auto') // read the pages as laid out, then look at what the PDF really contains (stage, written scenes, one-liners)
      const start = await fetch(`${backendUrl}/api/story-from-pdf`, { method: 'POST', body })
      const started = await start.json().catch(() => ({}))
      if (!start.ok) throw new Error(started.error || 'Could not upload the PDF.')
      const result = await waitForPdfJob(backendUrl, started.jobId, (message) => setProgress(message))
      onText(result.text, result)
      setNote(result)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  return (
    <div className="pdf-upload">
      <input ref={inputRef} type="file" accept="application/pdf,.pdf" onChange={handleFile} style={{ display: 'none' }} />
      {looksGarbled(text) && !busy && (
        <p className="feedback-note">This text looks broken (letters got garbled when it was copied from a PDF). Upload the PDF instead so Adu can read the pages. / कॉपी में अक्षर टूटे दिख रहे हैं — PDF upload करो।</p>
      )}
      <button type="button" className="cancel-button" onClick={() => inputRef.current?.click()} disabled={busy}>
        {busy ? 'Adu is reading the PDF…' : '📄 Upload PDF instead — Adu reads the pages'}
      </button>
      {busy && progress && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>{progress}</span></p>}
      {error && <p className="feedback-note">{error}</p>}
      {note && (
        <p className="floating-agent-note">
          {note.summary}{note.title ? ` Title: ${note.title}.` : ''} Please read the text once, then continue.
          {note.warnings?.length > 0 && <> <strong>Check:</strong> {note.warnings.join(' ')}</>}
        </p>
      )}
      {note?.analysis && !busy && <PdfFindings analysis={note.analysis} report={note.report ?? []} onImport={onImportScreenplay ? () => onImportScreenplay({ text: note.text, title: note.title }) : null} />}
    </div>
  )
}

// "Re-read a PDF into THIS project": upload the PDF, see what it holds, see exactly which scene of the project each written scene would go into
// (and which are left alone and why), then press the button. Only written text is filled in; the scene list never changes (server: pdfFill.js).
function PdfFillPanel({ backendUrl, sceneListId, onDone }) {
  const inputRef = useRef(null)
  const [phase, setPhase] = useState('idle') // idle | reading | planning | plan | applying | done
  const [progress, setProgress] = useState('')
  const [startedAt, setStartedAt] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [read, setRead] = useState(null) // the PDF reading result (text, analysis, report)
  const [plan, setPlan] = useState(null)
  const [replaceWritten, setReplaceWritten] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (phase === 'idle' || phase === 'plan' || phase === 'done') return undefined
    const id = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 500)
    return () => clearInterval(id)
  }, [phase, startedAt])

  const post = async (apply, replace) => {
    const response = await fetch(`${backendUrl}/api/scene-lists/${sceneListId}/pdf-fill`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: read.text, apply, replaceWritten: replace }),
    })
    const { data, problem } = await readServerAnswer(response)
    if (!response.ok || !data) throw new Error(data?.error || problem || 'Something went wrong. Please try again.')
    return data
  }

  async function handleFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(''); setResult(null); setPlan(null); setRead(null)
    setStartedAt(Date.now()); setSeconds(0)
    setPhase('reading'); setProgress('Uploading the PDF…')
    try {
      const body = new FormData()
      body.append('file', file)
      body.append('mode', 'auto')
      const start = await fetch(`${backendUrl}/api/story-from-pdf`, { method: 'POST', body })
      const started = await start.json().catch(() => ({}))
      if (!start.ok) throw new Error(started.error || 'Could not upload the PDF.')
      const got = await waitForPdfJob(backendUrl, started.jobId, setProgress)
      setRead(got)
      setPhase('planning'); setProgress('Matching the PDF\u2019s scenes with this project’s scenes…')
      const response = await fetch(`${backendUrl}/api/scene-lists/${sceneListId}/pdf-fill`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: got.text, apply: false, replaceWritten: false }),
      })
      const { data, problem } = await readServerAnswer(response)
      if (!response.ok || !data) throw new Error(data?.error || problem || 'Something went wrong. Please try again.')
      setPlan(data); setPhase('plan')
    } catch (e) {
      setError(e.message); setPhase('idle')
    }
  }

  async function refreshPlan(replace) {
    setReplaceWritten(replace)
    try { setPlan(await post(false, replace)) } catch (e) { setError(e.message) }
  }

  async function apply() {
    setPhase('applying'); setStartedAt(Date.now()); setSeconds(0); setProgress('Putting the written scenes into this project…'); setError('')
    try {
      const data = await post(true, replaceWritten)
      setResult(data); setPhase('done')
      onDone?.()
    } catch (e) {
      setError(`${e.message} Nothing was changed.`); setPhase('plan')
    }
  }

  const reset = () => { setPhase('idle'); setRead(null); setPlan(null); setResult(null); setError('') }
  const busy = phase === 'reading' || phase === 'planning' || phase === 'applying'
  const labelOf = { fill: '✓ will be filled in', skip_written: '⏭ already written — left as it is', not_sure: '❓ not sure which scene — left alone', pdf_one_liner: '✎ only a one-line summary in the PDF' }
  return (
    <div className="pdf-fill-panel">
      <input ref={inputRef} type="file" accept="application/pdf,.pdf" onChange={handleFile} style={{ display: 'none' }} />
      {phase === 'idle' && (
        <button type="button" className="cancel-button" onClick={() => inputRef.current?.click()}>📄 Re-read a PDF into this project (fill in written scenes)</button>
      )}
      {busy && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>{progress} <b>{Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s</b> — you can wait here.</span></p>}
      {error && <p className="feedback-note">{error}</p>}
      {read?.analysis && (phase === 'plan' || phase === 'done') && <div className="pdf-findings"><strong>🔎 What I found in your PDF</strong>{(read.report ?? []).slice(0, 2).map((line, i) => <p key={i}>{line}</p>)}</div>}
      {phase === 'plan' && plan && (
        <div className="pdf-findings">
          <strong>Where each scene of the PDF would go</strong>
          <p>
            {plan.counts.fill} to fill in{plan.counts.replace ? ` (${plan.counts.replace} replacing an already written scene)` : ''} · {plan.counts.skipWritten} already written (left) · {plan.counts.notSure} not sure (left alone) · {plan.counts.pdfOneLiner} only a one-liner in the PDF.
            The scene list itself is not changed.
          </p>
          {plan.warnings.map((w, i) => <p key={i} className="pdf-findings-warn">⚠ {w}</p>)}
          <ol className="pdf-findings-scenes">
            {plan.items.map((it, i) => (
              <li key={i} className={`is-${it.action === 'fill' ? 'written' : it.action}`}>
                {plan.items.some((x) => x.pdfEpisode !== plan.items[0].pdfEpisode) ? `Ep ${it.pdfEpisode} · ` : ''}PDF scene {it.pdfNumber} — {it.pdfHeading}
                <small> {labelOf[it.action]}{it.projectHeading ? ` → project scene ${it.sceneIndex + 1}: ${it.projectHeading}` : ''}{it.action === 'fill' && it.pdfDialogue ? ` · ${it.pdfDialogue} dialogue lines` : ''}</small>
              </li>
            ))}
          </ol>
          {plan.counts.skipWritten > 0 || replaceWritten ? (
            <label className="synopsis-switch">
              <input type="checkbox" checked={replaceWritten} onChange={(e) => refreshPlan(e.target.checked)} />
              <span>Also replace the scenes that are already written (the old version stays — ↶ Undo on the scene brings it back)</span>
            </label>
          ) : null}
          <div className="script-scene-form-actions">
            <button type="button" className="choose-button pdf-findings-import" onClick={apply} disabled={plan.counts.fill === 0}>
              {plan.counts.fill === 0 ? 'Nothing to fill in' : `✓ Put ${plan.counts.fill} scene${plan.counts.fill === 1 ? '' : 's'} into this project`}
            </button>
            <button type="button" className="cancel-button" onClick={reset}>Cancel</button>
          </div>
        </div>
      )}
      {phase === 'done' && result && (
        <div className="pdf-findings">
          <p><strong>✓ Done.</strong> {result.filled} scene{result.filled === 1 ? '' : 's'} filled in, written exactly as in the PDF. Each one is a new version of the scene — ↶ Undo on a scene brings the old one back.</p>
          <button type="button" className="cancel-button" onClick={reset}>OK</button>
        </div>
      )}
    </div>
  )
}

// The first screen after login (no project open): two choices. "Create a film from your idea" opens the usual idea screen; "Upload your draft"
// opens DraftUpload below.
function HomeChoice({ onIdea, onDraft }) {
  return (
    <div className="home-choice">
      <h1 className="empty-state-greeting">What do you want to do?</h1>
      <div className="home-choice-cards">
        <button type="button" className="home-choice-card" onClick={onIdea}>
          <span className="home-choice-icon" aria-hidden="true">💡</span>
          <strong>Create a film from your idea</strong>
          <small>Start with an idea and build it step by step.</small>
        </button>
        <button type="button" className="home-choice-card" onClick={onDraft}>
          <span className="home-choice-icon" aria-hidden="true">📄</span>
          <strong>Upload your draft</strong>
          <small>Already have something written? Upload it — I will tell you which stage it is at and carry on from there.</small>
        </button>
      </div>
    </div>
  )
}

const DRAFT_STAGES = [['idea', 'Idea'], ['synopsis', 'Story synopsis'], ['bitsheet', 'Three-act / Bit Sheet'], ['scenelist', 'Scene one-liners'], ['screenplay', 'Screenplay with dialogue']]
const DRAFT_STAGE_OF = { idea: 'idea', characters: 'idea', synopsis: 'synopsis', bit_sheet: 'bitsheet', scene_list: 'scenelist', screenplay: 'screenplay' }

// "Upload your draft": any file → it is read → the app says which stage it is at (and, for a screenplay, how many scenes are written and how many are
// only one-liners) → one short question at most → the draft is taken to that stage. Nothing is made until the writer presses the proceed button.
// Sending a file to the server from a phone: the file is first copied into memory (a file picked from Drive / WhatsApp / Downloads can stop being
// readable halfway through the upload, which the browser reports only as "Failed to fetch"), and when the server cannot be reached (it may be waking
// up after sleeping, which takes about a minute) the upload is tried again a few times before giving up with a plain message.
async function uploadFileWithRetries(url, file, fields, onProgress) {
  let copy = file
  try { copy = new File([await file.arrayBuffer()], file.name, { type: file.type }) } catch { /* the original file is used */ }
  let lastError
  for (let attempt = 1; attempt <= 3; attempt++) {
    const body = new FormData()
    body.append('file', copy)
    for (const [key, value] of Object.entries(fields ?? {})) body.append(key, value)
    try {
      return await fetch(url, { method: 'POST', body })
    } catch (error) {
      lastError = error
      if (attempt < 3) {
        onProgress?.(`Could not reach the server — it may be waking up. Trying again (${attempt + 1} of 3)…`)
        await new Promise((resolve) => setTimeout(resolve, 15000))
      }
    }
  }
  throw new Error(`Could not reach the server (${lastError?.message ?? 'no answer'}). It may still be waking up after a rest or restarting after an update — wait a minute and choose the file again. Check your internet connection too.`)
}

function DraftUpload({ backendUrl, onBack, onImportScreenplay, onStartStage, onUseAsIdea }) {
  const inputRef = useRef(null)
  const actsInputRef = useRef(null)
  const [phase, setPhase] = useState('idle') // idle | reading | ready | going
  const [progress, setProgress] = useState('')
  const [startedAt, setStartedAt] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const [draft, setDraft] = useState(null) // { text, title, analysis, report, fileName }
  const [stage, setStage] = useState('idea')
  const [total, setTotal] = useState('')
  // what the draft is: a film, a series, or one episode of a series — and how long (asked once the draft has been looked at)
  const [kind, setKind] = useState('film') // film | series | episode
  const [minutes, setMinutes] = useState('120') // film: the whole film · series / episode: one episode
  const [episodes, setEpisodes] = useState('8')
  const [thisEpisode, setThisEpisode] = useState('1')
  const [error, setError] = useState('')
  // "my film comes in 3 parts": Act 1, Act 2 and Act 3 as three files, read in order and kept as ONE film (never as three stories)
  const [actsMode, setActsMode] = useState(false)
  const [actFiles, setActFiles] = useState([]) // the parts, in reading order (any number from 2 up; three for a film in three acts)
  const addActFiles = (list) => setActFiles((cur) => {
    const added = [...list].filter((f) => !cur.some((c) => c.name === f.name && c.size === f.size))
    // several files picked at once arrive in their name order (act1, act2, act3 — numbers counted as numbers), and can be moved afterwards
    added.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    return [...cur, ...added].slice(0, 12)
  })
  const moveActFile = (i, d) => setActFiles((cur) => { const n = [...cur]; const j = i + d; if (j < 0 || j >= n.length) return cur; [n[i], n[j]] = [n[j], n[i]]; return n })

  useEffect(() => {
    if (phase !== 'reading' && phase !== 'going') return undefined
    const id = setInterval(() => setSeconds(Math.round((Date.now() - startedAt) / 1000)), 500)
    return () => clearInterval(id)
  }, [phase, startedAt])

  // the three parts of one film: each file is read (PDFs page by page by the AI) and the texts are joined in order into ONE screenplay
  async function readActs() {
    const files = actFiles
    if (files.length < 2) { setError('Choose at least two files — the parts of your film, for example Act 1, Act 2 and Act 3.'); return }
    setError(''); setDraft(null)
    setStartedAt(Date.now()); setSeconds(0)
    setPhase('reading')
    try {
      const parts = []
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]
        const label = files.length === 3 ? `Act ${i + 1} of 3` : `Part ${i + 1} of ${files.length}`
        setProgress(`${label}: uploading ${file.name}…`)
        let text; let title = ''
        if (/\.pdf$/i.test(file.name)) {
          const start = await uploadFileWithRetries(`${backendUrl}/api/story-from-pdf`, file, { mode: 'auto' }, (m) => setProgress(`${label}: ${m}`))
          const started = await start.json().catch(() => ({}))
          if (!start.ok) throw new Error(`${label}: ${started.error || 'could not upload the file.'}`)
          const got = await waitForPdfJob(backendUrl, started.jobId, (m) => setProgress(`${label}: ${m}`))
          text = got.text; title = got.title || ''
        } else {
          const response = await uploadFileWithRetries(`${backendUrl}/api/draft/read-file`, file, {}, (m) => setProgress(`${label}: ${m}`))
          const { data, problem } = await readServerAnswer(response)
          if (!response.ok || !data) throw new Error(`${label}: ${data?.error || problem || 'I could not read this file type.'}`)
          text = data.text; title = data.title || ''
        }
        if (!String(text ?? '').trim()) throw new Error(`${label}: I could not find any readable text in ${file.name}.`)
        // a lone "ACT TWO" heading at the top of a part is a label of the part, not a line of the film
        text = stripActLabel(text)
        parts.push({ text, title, name: file.name })
      }
      const text = joinActs(parts.map((x) => x.text))
      setProgress('Looking at what your film contains…')
      const response = await fetch(`${backendUrl}/api/draft/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
      const { data, problem } = await readServerAnswer(response)
      if (!response.ok || !data) throw new Error(data?.error || problem || 'Something went wrong. Please try again.')
      const { analysis, report } = data
      if (analysis.stage === 'empty') throw new Error('I could not find any readable text in these files.')
      setDraft({ text, title: parts.find((x) => x.title)?.title || '', analysis, report, fileName: `${parts.length === 3 ? 'Act 1 + Act 2 + Act 3' : `${parts.length} parts`} (${parts.map((x) => x.name).join(', ')})`, acts: parts.length })
      setStage(DRAFT_STAGE_OF[analysis.stage] ?? 'idea')
      setTotal(String(Math.max(analysis.totals?.scenes ?? 0, 1)))
      setKind('film'); setMinutes('120') // three acts are ONE film
      setPhase('ready')
    } catch (e) {
      setError(e.message); setPhase('idle')
    }
  }

  async function handleFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(''); setDraft(null)
    setStartedAt(Date.now()); setSeconds(0)
    setPhase('reading'); setProgress('Uploading your file…')
    try {
      let text; let title = ''; let analysis; let report
      if (/\.pdf$/i.test(file.name)) {
        const start = await uploadFileWithRetries(`${backendUrl}/api/story-from-pdf`, file, { mode: 'auto' }, setProgress)
        const started = await start.json().catch(() => ({}))
        if (!start.ok) throw new Error(started.error || 'Could not upload the file.')
        const got = await waitForPdfJob(backendUrl, started.jobId, setProgress)
        ;({ text, title, analysis, report } = got)
      } else {
        const response = await uploadFileWithRetries(`${backendUrl}/api/draft/read-file`, file, {}, setProgress)
        const { data, problem } = await readServerAnswer(response)
        if (!response.ok || !data) throw new Error(data?.error || problem || 'I could not read this file type. Try PDF, Word, text, Final Draft or Fountain.')
        text = data.text; title = data.title || ''
      }
      if (!analysis) {
        setProgress('Looking at what your draft contains…')
        const response = await fetch(`${backendUrl}/api/draft/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
        const { data, problem } = await readServerAnswer(response)
        if (!response.ok || !data) throw new Error(data?.error || problem || 'Something went wrong. Please try again.')
        ;({ analysis, report } = data)
      }
      if (analysis.stage === 'empty') throw new Error('I could not find any readable text in this file.')
      setDraft({ text, title, analysis, report, fileName: file.name })
      setStage(DRAFT_STAGE_OF[analysis.stage] ?? 'idea')
      setTotal(String(Math.max(analysis.totals?.scenes ?? 0, 1)))
      const found = Number(analysis.totals?.episodes) || Number(analysis.episodeHeadings) || 0
      if (found >= 2) { setKind('series'); setEpisodes(String(found)); setMinutes('20') } else { setKind('film'); setMinutes('120') }
      setPhase('ready')
    } catch (e) {
      setError(e.message); setPhase('idle')
    }
  }

  async function proceed() {
    setPhase('going'); setStartedAt(Date.now()); setSeconds(0); setProgress('Starting…'); setError('')
    try {
      if (stage === 'idea') await onUseAsIdea(draft.text, format)
      else if (stage === 'screenplay' || stage === 'scenelist') await onImportScreenplay({ text: draft.text, title: draft.title, format, targetScenes: kind === 'film' && Number(total) > (draft.analysis.totals?.scenes ?? 0) ? Number(total) : undefined })
      else await onStartStage(stage, draft.text, draft.analysis, format)
    } catch (e) {
      setError(e.message || 'Something went wrong.')
    }
    setPhase('ready')
  }

  const a = draft?.analysis
  const t = a?.totals
  const unwritten = t ? t.oneLiner + t.empty : 0
  const detected = a ? (DRAFT_STAGES.find(([k]) => k === DRAFT_STAGE_OF[a.stage])?.[1] ?? 'Idea') : ''
  const sceneStage = stage === 'screenplay' || stage === 'scenelist'
  const minutesNumber = Number(minutes) > 0 ? Number(minutes) : undefined
  const episodesNumber = Math.max(1, Math.floor(Number(episodes)) || 1)
  const asEpisode = kind === 'episode' && sceneStage // "one episode" only makes sense when the scenes themselves are brought in
  const format = kind === 'film'
    ? { type: 'film', runtimeMinutes: minutesNumber }
    : { type: 'series', episodeCount: episodesNumber, episodeMinutes: minutesNumber, ...(asEpisode ? { thisEpisode: Math.min(episodesNumber, Math.max(1, Math.floor(Number(thisEpisode)) || 1)) } : {}) }
  return (
    <div className="draft-upload">
      <button type="button" className="cancel-button" onClick={onBack}>← Back</button>
      <h2>Upload your draft</h2>
      <input ref={inputRef} type="file" multiple onChange={handleFile} style={{ display: 'none' }} />
      {(phase === 'idle' || phase === 'reading') && (
        <>
          <p>Choose your file — a <b>PDF</b>, <b>text</b> file, <b>Word</b> file, an <b>Excel</b> scene table (.xlsx), <b>Final Draft</b> (.fdx), a script / <b>Fountain</b> file, or any other relevant file. I will read it and tell you which stage your draft is at.</p>
          {!actsMode && (
            <>
              <button type="button" className="choose-button" onClick={() => inputRef.current?.click()} disabled={phase === 'reading'}>
                {phase === 'reading' ? 'Reading your draft…' : '📎 Choose a file (or several files)'}
              </button>
              <button type="button" className="cancel-button" onClick={() => setActsMode(true)} disabled={phase === 'reading'}>🎬 My film is in parts (Act 1, Act 2, Act 3…)</button>
            </>
          )}
          {actsMode && (
            <div className="draft-acts">
              <p>Choose <b>all the parts of ONE film</b> at once (hold Ctrl or Shift to pick several) — for example Act 1, Act 2 and Act 3, each with its screenplay and dialogues. They are read in the order below and kept as <b>one film</b>, never as separate stories.</p>
              <input ref={actsInputRef} type="file" multiple style={{ display: 'none' }} onChange={(e) => { addActFiles(e.target.files ?? []); e.target.value = '' }} />
              <button type="button" className="choose-button" onClick={() => actsInputRef.current?.click()} disabled={phase === 'reading'}>📎 {actFiles.length ? 'Add more files' : 'Choose the files'}</button>
              {actFiles.length > 0 && (
                <ol className="draft-acts-list">
                  {actFiles.map((f, i) => (
                    <li key={`${f.name}-${f.size}`}>
                      <b>{actFiles.length === 3 ? `Act ${i + 1}` : `Part ${i + 1}`}</b> — {f.name}{' '}
                      <button type="button" className="cancel-button" onClick={() => moveActFile(i, -1)} disabled={phase === 'reading' || i === 0} title="Move up">↑</button>{' '}
                      <button type="button" className="cancel-button" onClick={() => moveActFile(i, 1)} disabled={phase === 'reading' || i === actFiles.length - 1} title="Move down">↓</button>{' '}
                      <button type="button" className="cancel-button" onClick={() => setActFiles((cur) => cur.filter((_, j) => j !== i))} disabled={phase === 'reading'} title="Remove">✕</button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="script-scene-form-actions">
                <button type="button" className="choose-button" onClick={readActs} disabled={phase === 'reading' || actFiles.length < 2}>
                  {phase === 'reading' ? 'Reading your film…' : `📖 Read ${actFiles.length >= 2 ? `all ${actFiles.length} parts` : 'the parts'} as one film`}
                </button>
                <button type="button" className="cancel-button" onClick={() => { setActsMode(false); setActFiles([]) }} disabled={phase === 'reading'}>Use one file instead</button>
              </div>
            </div>
          )}
        </>
      )}
      {(phase === 'reading' || phase === 'going') && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>{progress} <b>{Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s</b> — you can wait here.</span></p>}
      {error && <p className="feedback-note">{error}</p>}
      {(phase === 'ready' || phase === 'going') && a && (
        <div className="pdf-findings">
          <strong>🔎 {draft.fileName}</strong>
          {a.stage === 'screenplay' ? (
            <p>This draft is in the <b>Screenplay stage</b>. It has <b>{t.scenes} scene{t.scenes === 1 ? '' : 's'}</b>: <b>{t.written}</b> written with dialogue{unwritten ? <> and <b>{unwritten}</b> with only a one-liner (still to be written)</> : ' — nothing is missing'}.</p>
          ) : (
            <>{draft.report.slice(0, 2).map((line, i) => <p key={i}>{line}</p>)}</>
          )}
          {a.warnings?.length > 0 && <p className="pdf-findings-warn">⚠ {a.warnings.slice(0, 2).join(' ')}</p>}
          {a.stage === 'characters' && stage === 'idea' && <p>This looks like a list of characters. It will be kept as your idea text, so the story can be built around these people — add the story line in the idea box before you go on.</p>}
          {(stage === 'synopsis' || stage === 'bitsheet') && a.episodeHeadings >= 2 && <p>It has {a.episodeHeadings} episodes, so it will be made as a <b>series</b> of {a.episodeHeadings} episodes.</p>}
          <div className="draft-format">
            <label className="draft-stage-pick">
              What is this?
              <select value={draft?.acts ? 'film' : kind === 'episode' && !sceneStage ? 'series' : kind} disabled={Boolean(draft?.acts)} onChange={(e) => { const next = e.target.value; setKind(next); setMinutes(next === 'film' ? '120' : '20') }}>
                <option value="film">A film{draft?.acts ? ' (your 3 acts are one film)' : ''}</option>
                {!draft?.acts && <option value="series">A web series (all its episodes are in this draft, or will be made)</option>}
                {sceneStage && !draft?.acts && <option value="episode">One episode of a series</option>}
              </select>
            </label>
            {kind !== 'film' && (
              <label className="draft-total">
                {asEpisode ? 'How many episodes will the whole series have?' : 'How many episodes?'}
                <input type="number" min="1" max="500" value={episodes} onChange={(e) => setEpisodes(e.target.value)} />
              </label>
            )}
            {asEpisode && (
              <label className="draft-total">
                This draft is episode number
                <input type="number" min="1" max={episodesNumber} value={thisEpisode} onChange={(e) => setThisEpisode(e.target.value)} />
              </label>
            )}
            <label className="draft-total">
              {kind === 'film' ? 'How long is the film (minutes)?' : 'How long is each episode (minutes)?'}
              <input type="number" min="1" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </label>
            <p className="draft-format-note">The writer AI uses this to size every scene it writes for you.</p>
          </div>
          {sceneStage && kind === 'film' && (
            <label className="draft-total">
              How many scenes should the film have in all? (you can raise it; I will keep the number)
              <input type="number" min={t.scenes || 1} value={total} onChange={(e) => setTotal(e.target.value)} />
            </label>
          )}
          <label className="draft-stage-pick">
            Take it to:
            <select value={stage} onChange={(e) => setStage(e.target.value)}>
              {DRAFT_STAGES.map(([key, label]) => <option key={key} value={key}>{label}{DRAFT_STAGE_OF[a.stage] === key ? ' (what I found)' : ''}</option>)}
            </select>
          </label>
          {stage !== (DRAFT_STAGE_OF[a.stage] ?? 'idea') && <p className="pdf-findings-warn">I found “{detected}”. If you choose another stage, anything written beyond that stage is not carried over.</p>}
          <div className="script-scene-form-actions">
            <button type="button" className="choose-button pdf-findings-import" onClick={proceed} disabled={phase === 'going'}>
              {phase === 'going' ? 'Starting…' : `✓ Proceed with this draft${a.stage === 'screenplay' && stage === 'screenplay' ? ` (${t.written} scene${t.written === 1 ? '' : 's'} kept as written)` : ''}`}
            </button>
            <button type="button" className="cancel-button" onClick={() => { setDraft(null); setPhase('idle') }}>Choose another file</button>
          </div>
        </div>
      )}
    </div>
  )
}

// "What I found in your PDF": the result of looking at the PDF before anything is made from it — which stage it is at, how many scenes are
// really written (with their dialogue) and which have only a one-line summary. Nothing is changed by this card.
function PdfFindings({ analysis, report, onImport }) {
  const [open, setOpen] = useState(false)
  const [starting, setStarting] = useState(false)
  const scenes = analysis.scenes ?? []
  const written = analysis.totals?.written ?? 0
  const losesWords = analysis.stage === 'screenplay'
  return (
    <div className={`pdf-findings${losesWords ? ' is-warning' : ''}`}>
      <strong>🔎 What I found in your PDF</strong>
      {report.map((line, i) => <p key={i}>{line}</p>)}
      {losesWords && (
        <p className="pdf-findings-warn">
          {onImport
            ? `⚠ Do not use “Let's go” below for this PDF: it would keep only short summaries and the dialogue of the ${written} written scene${written === 1 ? '' : 's'} would be lost. Press the green button instead — it puts every scene into your project exactly as it is written.`
            : `⚠ This PDF already has written scenes (${written}). Starting from “Scene One-Liners”, “Bit Sheet” or “Synopsis” keeps only short summaries — the dialogue would NOT be carried over.`}
        </p>
      )}
      {losesWords && onImport && (
        <button type="button" className="choose-button pdf-findings-import" disabled={starting}
          onClick={async () => { setStarting(true); try { await onImport() } finally { setStarting(false) } }}>
          {starting ? 'Starting…' : `✓ Make my project from this screenplay (${analysis.totals.scenes} scenes, nothing skipped)`}
        </button>
      )}
      {scenes.length > 0 && (
        <>
          <button type="button" className="cancel-button" onClick={() => setOpen((o) => !o)}>{open ? 'Hide the scene list' : `Show all ${scenes.length} scenes`}</button>
          {open && (
            <ol className="pdf-findings-scenes">
              {scenes.map((sc) => (
                <li key={`${sc.episode}-${sc.number}`} className={`is-${sc.state}`}>
                  <span aria-hidden="true">{sc.state === 'written' ? '✓' : '✎'}</span> {analysis.totals.episodes > 1 ? `Ep ${sc.episode} · ` : ''}Scene {sc.number} — {sc.heading}
                  <small> {sc.state === 'written' ? `written (${sc.dialogueLines} dialogue, ${sc.actionLines} action)` : sc.state === 'one_liner' ? 'one-line summary only' : 'empty'}</small>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  )
}

// CASTING PANEL: the people in the Casting PPT, a one-click "find important characters from the
// script" (Adu lists them by priority, you add the ones you want), and the English/Odia download.
const CASTING_SECTIONS = [
  ['protagonist', 'Protagonist'], ['heroine', 'Heroines'], ['villain', 'Villains'], ['sidekick', 'Sidekicks'], ['supporting', 'Key supporting'],
]

function CastingPanel({ t, backendUrl, sheet }) {
  const base = `${backendUrl}/api/character-sheet/${sheet.id}`
  const [cast, setCast] = useState(null)
  const [candidates, setCandidates] = useState(null)
  const [finding, setFinding] = useState(false)
  const [error, setError] = useState('')
  const [listText, setListText] = useState(sheet.casting?.listText || '')
  const [buildingList, setBuildingList] = useState(false)

  async function call(path, method, body) {
    const res = await fetch(`${base}/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.')
    return data
  }

  useEffect(() => {
    let alive = true
    call('casting', 'GET').then((d) => alive && setCast(d.cast)).catch((e) => alive && setError(e.message))
    return () => { alive = false }
  }, [sheet.id])

  async function find() {
    setFinding(true)
    setError('')
    try {
      const data = await call('find-characters', 'POST')
      setCandidates(data.candidates)
    } catch (e) {
      setError(e.message)
    } finally {
      setFinding(false)
    }
  }

  async function add(list) {
    setError('')
    try {
      const data = await call('casting-add', 'POST', { characters: list })
      setCast(data.cast)
      const added = new Set(list.map((c) => c.name))
      setCandidates((cur) => cur && cur.filter((c) => !added.has(c.name)))
    } catch (e) {
      setError(e.message)
    }
  }

  async function remove(name) {
    setError('')
    try {
      setCast((await call('casting-remove', 'POST', { name })).cast)
    } catch (e) {
      setError(e.message)
    }
  }

  async function move(name, group) {
    const before = cast
    setCast(cast.map((c) => (c.name === name ? { ...c, group } : c)))
    try {
      await call('casting-groups', 'PUT', { groups: { [name]: group } })
    } catch (e) {
      setCast(before)
      setError(e.message)
    }
  }

  async function buildFromList() {
    setBuildingList(true)
    setError('')
    try {
      setCast((await call('casting-list', 'POST', { listText })).cast)
    } catch (e) {
      setError(e.message)
    } finally {
      setBuildingList(false)
    }
  }

  const labelOf = (key) => CASTING_SECTIONS.find(([k]) => k === key)?.[1] ?? key

  return (
    <div className="casting-panel">
      <h3>🎬 Casting PPT {cast ? `(${cast.length} characters in it)` : ''}</h3>

      {cast && (
        <div className="casting-groups">
          {CASTING_SECTIONS.map(([key, label]) => {
            const members = cast.filter((c) => c.group === key)
            if (!members.length) return null
            return (
              <div key={key} className="casting-group">
                <strong>{label} ({members.length})</strong>
                {members.map((c) => (
                  <div key={c.name} className="casting-row">
                    <span>{c.name}{c.odiaName ? ` (${c.odiaName})` : ''}</span>
                    <select value={c.group} onChange={(e) => move(c.name, e.target.value)}>
                      {CASTING_SECTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>
                    <button type="button" className="cancel-button" onClick={() => remove(c.name)} title="Take out of the PPT">✕</button>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      )}

      <button type="button" className="choose-button" onClick={find} disabled={finding}>
        {finding ? 'Adu is reading the script…' : '🔍 Find other important characters from the script'}
      </button>
      {finding && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>Looking through the story, scenes and characters — about a minute…</span></p>}
      {error && <p className="feedback-note">{error}</p>}

      {candidates && (
        <div className="casting-candidates">
          {candidates.length === 0 ? (
            <p>Adu found no more important characters beyond the ones already in the PPT.</p>
          ) : (
            <>
              <p><strong>Adu found {candidates.length} more, most important first:</strong></p>
              {candidates.map((c) => (
                <div key={c.name} className="casting-row">
                  <span>
                    <strong>{c.rank}. {c.name}{c.odiaName ? ` (${c.odiaName})` : ''}</strong> — {labelOf(c.group)} · screen time {c.screenTime || '?'} · importance {c.score || '?'}
                    {c.importance?.en ? <><br /><small>{c.importance.en}</small></> : null}
                  </span>
                  <button type="button" className="choose-button" onClick={() => add([c])}>＋ Add to PPT</button>
                </div>
              ))}
              {candidates.length > 1 && <button type="button" className="cancel-button" onClick={() => add(candidates)}>Add all {candidates.length}</button>}
            </>
          )}
        </div>
      )}

      <DownloadChoiceButton
        t={t}
        label={`🎬 Download Casting PPT${cast ? ` (${cast.length} characters)` : ''}`}
        className="export-button"
        pdfUrl={`${base}/export-casting-ppt?lang=en`}
        excelUrl={`${base}/export-casting-ppt?lang=or`}
        pdfLabel="English"
        excelLabel="ଓଡ଼ିଆ (Odia)"
      />

      <details>
        <summary><small>Or paste my own list of characters</small></summary>
        <MicTextarea
          className="feedback-textarea"
          value={listText}
          onChange={(e) => setListText(e.target.value)}
          placeholder={'1\tSoumya (ସୌମ୍ୟ)\tVery High\t10/10\n2\tSulagna (ସୁଲଗ୍ନା)\tVery High\t9.5/10'}
        />
        <button type="button" className="cancel-button" onClick={buildFromList} disabled={buildingList || !listText.trim()}>
          {buildingList ? 'Adu is writing the casting details…' : 'Use this list (replaces the PPT list)'}
        </button>
      </details>
    </div>
  )
}

function MicTextarea({ value, onChange, className, wrapClassName, ...rest }) {
  const { t, dictationLanguage, onDictationLanguageChange } = useDictationContext()
  return (
    <span className={wrapClassName ? `mic-field-wrap mic-field-wrap-textarea ${wrapClassName}` : 'mic-field-wrap mic-field-wrap-textarea'}>
      <textarea className={className} value={value} onChange={onChange} {...rest} />
      <MicButton
        t={t}
        dictationLanguage={dictationLanguage}
        onDictationLanguageChange={onDictationLanguageChange}
        wrapClassName="mic-field-mic-wrap"
        className="mic-field-mic"
        title={t.micButtonTitle}
        listeningTitle={t.micButtonListeningTitle}
        onResult={(text) => onChange({ target: { value: value && value.trim() ? `${value.trim()} ${text}` : text } })}
      />
    </span>
  )
}

// A Messenger-style slide-in panel that replaces the old bare bottom input
// bar for every "type your changes" flow in the app (breakdown revise,
// schedule revise, pitch deck revise, etc. — one per barConfig.stageKey).
// The real problem this fixes: the old bar cleared itself on submit with no
// visible trace of what was typed or whether anything actually happened —
// exactly what silently swallowed a real request earlier in this project.
// History persists per (project, stage) in localStorage so re-opening the
// panel later still shows what was asked and what happened.
function ChangesChatPanel({ t, historyKey, barConfig, isBusy, errorMessage, currentUserName, openSignal, clearDraftHistorySignal, dictationLanguage, onDictationLanguageChange }) {
  const [isOpen, setIsOpen] = useState(false)
  const { position, handlePointerDown, hasDraggedRef } = useDraggableTogglePosition(
    CHANGES_CHAT_TOGGLE_POSITION_STORAGE_KEY,
    () => ({ x: window.innerWidth - 80, y: window.innerHeight - 80 })
  )
  const [historiesByKey, setHistoriesByKey] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('filmmaking-app:chatHistories') || '{}')
    } catch {
      return {}
    }
  })
  const wasBusyRef = useRef(false)
  const messagesEndRef = useRef(null)

  function handleToggleClick() {
    if (hasDraggedRef.current) return
    setIsOpen((v) => !v)
  }

  useEffect(() => {
    if (openSignal) setIsOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal])

  // A project has no id yet until its first successful generation, so its
  // chat history is filed under a placeholder "new:<stage>" key. Without
  // this, starting a fresh idea after abandoning a previous unsaved one
  // would resurface that previous attempt's messages — they share the same
  // placeholder. "New Idea" bumps this signal to actually delete that
  // placeholder bucket, not just hide it.
  useEffect(() => {
    if (!clearDraftHistorySignal) return
    setHistoriesByKey((prev) => {
      const next = Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('new:')))
      try {
        localStorage.setItem('filmmaking-app:chatHistories', JSON.stringify(next))
      } catch {
        // Private-browsing/storage-blocked — fine, nothing to clean up then.
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clearDraftHistorySignal])

  const messages = historiesByKey[historyKey] ?? []

  function appendMessage(msg) {
    setHistoriesByKey((prev) => {
      const next = { ...prev, [historyKey]: [...(prev[historyKey] ?? []), msg] }
      try {
        localStorage.setItem('filmmaking-app:chatHistories', JSON.stringify(next))
      } catch {
        // Private-browsing/storage-blocked — the chat still works for this
        // session, it just won't survive a reload. Not worth surfacing.
      }
      return next
    })
  }

  useEffect(() => {
    if (wasBusyRef.current && !isBusy) {
      // A submit handler clears the global error at its own start and only
      // ever sets it again on ITS OWN failure — so by the time busy flips
      // back to false in the same update, this reliably reflects whether
      // THIS submission succeeded, not some unrelated stale error.
      appendMessage({
        role: 'system',
        text: errorMessage ? `${t.changesChatErrorMessage} ${errorMessage}` : t.changesChatAppliedMessage,
      })
    }
    wasBusyRef.current = isBusy
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBusy])

  useEffect(() => {
    if (isOpen) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, isOpen, isBusy])

  function handleSend() {
    if (!barConfig.canSubmit) return
    appendMessage({ role: 'user', text: barConfig.value })
    barConfig.onSubmit()
  }

  return (
    <>
      <button
        className="changes-chat-toggle"
        style={{ left: position.x, top: position.y }}
        onPointerDown={handlePointerDown}
        onClick={handleToggleClick}
        title={t.changesChatToggleLabel}
      >
        {ICONS.penNib}
      </button>
      <div className={isOpen ? 'changes-chat-panel open' : 'changes-chat-panel'}>
        <div className="changes-chat-header">
          <strong>{t.changesChatHeading}</strong>
          <button className="changes-chat-close" onClick={() => setIsOpen(false)}>
            ✕
          </button>
        </div>
        <div className="changes-chat-messages">
          {messages.length === 0 && (
            <div className="agent-chat-greeting">
              <p className="agent-chat-greeting-hi">{currentUserName ? `${t.agentChatGreetingHi} ${currentUserName}` : t.agentChatGreetingHi}</p>
              <p className="agent-chat-greeting-prompt">{t.changesChatEmptyNote}</p>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={m.role === 'user' ? 'changes-chat-bubble user' : 'changes-chat-bubble system'}>
              {m.text}
            </div>
          ))}
          {isBusy && (
            <div className="changes-chat-bubble system changes-chat-progress">
              <span className="changes-chat-dot" />
              <span className="changes-chat-dot" />
              <span className="changes-chat-dot" />
            </div>
          )}
          <AnalyzingProgressBar active={isBusy} label={t.changesChatWorkingLabel} estimatedSeconds={30} />
          <div ref={messagesEndRef} />
        </div>
        <div className="changes-chat-input-row">
          <input
            type="text"
            className="changes-chat-input"
            value={barConfig.value}
            onChange={(e) => barConfig.onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleSend()
              }
            }}
            placeholder={barConfig.placeholder}
            disabled={barConfig.disabled}
          />
          <MicButton
            t={t}
            dictationLanguage={dictationLanguage}
            onDictationLanguageChange={onDictationLanguageChange}
            wrapClassName="changes-chat-mic-wrap"
            className="changes-chat-mic"
            title={t.micButtonTitle}
            listeningTitle={t.micButtonListeningTitle}
            onResult={(text) => barConfig.onChange(barConfig.value.trim() ? `${barConfig.value.trim()} ${text}` : text)}
          />
          <button
            className={barConfig.stageKey === 'idea' ? 'changes-chat-send changes-chat-send-labeled' : 'changes-chat-send'}
            onClick={handleSend}
            disabled={!barConfig.canSubmit}
          >
            {isBusy ? '…' : barConfig.stageKey === 'idea' ? t.generateIdeaButton : '↵'}
          </button>
        </div>
      </div>
    </>
  )
}

// The real conversational agent — server-persisted history shared by every
// login, backed by the /api/agent-chat/... endpoints — replacing
// ChangesChatPanel for the 'schedule' and 'breakdown' stages, the only ones
// with a wired-up agent right now. Visually it reuses the exact same
// classes/hover-open behavior as ChangesChatPanel so the rest of the app
// doesn't need to know two different chat mechanisms exist. A photo can be
// attached right in the input — a handwritten AD note, or a person's photo
// for a casting decision — instead of a separate upload button elsewhere.
function AgentChatPanel({ t, BACKEND_URL, conceptId, stageKey, currentUserName, onScheduleUpdated, onCastMemberUpdated, onBreakdownUpdated }) {
  const { dictationLanguage, onDictationLanguageChange } = useDictationContext()
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [inputText, setInputText] = useState('')
  const [attachedFiles, setAttachedFiles] = useState([])
  const [isSending, setIsSending] = useState(false)
  const [resolvingId, setResolvingId] = useState(null)
  const [error, setError] = useState(null)
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const messagesEndRef = useRef(null)
  const fileInputRef = useRef(null)
  const documentInputRef = useRef(null)
  const { position, handlePointerDown, hasDraggedRef } = useDraggableTogglePosition(
    CHANGES_CHAT_TOGGLE_POSITION_STORAGE_KEY,
    () => ({ x: window.innerWidth - 80, y: window.innerHeight - 80 })
  )

  function handleToggleClick() {
    if (hasDraggedRef.current) return
    setIsOpen((v) => !v)
  }

  useEffect(() => {
    if (!conceptId) return
    let cancelled = false
    fetch(`${BACKEND_URL}/api/agent-chat/${conceptId}/${stageKey}/history`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled) setMessages(data.messages ?? [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [conceptId, stageKey, BACKEND_URL])

  useEffect(() => {
    if (isOpen) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, isOpen, isSending])

  function handleFileSelected(event) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length > 0) setAttachedFiles((prev) => [...prev, ...files])
  }

  function handleRemoveAttachedFileClick(index) {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index))
  }

  async function handleSend() {
    if (isSending || (!inputText.trim() && attachedFiles.length === 0)) return
    setIsSending(true)
    setError(null)

    const formData = new FormData()
    formData.append('message', inputText.trim())
    attachedFiles.forEach((file) => formData.append('attachments', file))
    setInputText('')
    setAttachedFiles([])

    try {
      const response = await fetch(`${BACKEND_URL}/api/agent-chat/${conceptId}/${stageKey}/message`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || t.genericError)
        setIsSending(false)
        return
      }
      setMessages((prev) => [...prev, data.userMessage, data.assistantMessage])
    } catch {
      setError(t.genericError)
    }

    setIsSending(false)
  }

  async function handleResolveAction(messageId, decision) {
    setResolvingId(messageId)
    setError(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/agent-chat/${conceptId}/${stageKey}/resolve-action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, decision }),
      })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || t.genericError)
        setResolvingId(null)
        return
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, resolved: decision, resolvedScheduleSummary: data.scheduleSummary ?? null } : m))
      )
      if (data.schedule) onScheduleUpdated?.(data.schedule)
      if (data.castMember) onCastMemberUpdated?.(data.castMember)
      if (data.breakdown) onBreakdownUpdated?.(data.breakdown)
    } catch {
      setError(t.genericError)
    }

    setResolvingId(null)
  }

  return (
    <>
      <button
        className="changes-chat-toggle"
        style={{ left: position.x, top: position.y }}
        onPointerDown={handlePointerDown}
        onClick={handleToggleClick}
        title={t.changesChatToggleLabel}
      >
        {ICONS.penNib}
      </button>
      <div className={isOpen ? 'changes-chat-panel open' : 'changes-chat-panel'}>
        <div className="changes-chat-header">
          <strong>{t.changesChatHeading}</strong>
          <button className="changes-chat-close" onClick={() => setIsOpen(false)}>
            ✕
          </button>
        </div>
        <div className="changes-chat-messages">
          {messages.length === 0 && (
            <div className="agent-chat-greeting">
              <p className="agent-chat-greeting-hi">{currentUserName ? `${t.agentChatGreetingHi} ${currentUserName}` : t.agentChatGreetingHi}</p>
              <p className="agent-chat-greeting-prompt">{t.agentChatGreetingPrompt}</p>
              <div className="agent-chat-suggestions">
                {(stageKey === 'schedule'
                  ? [t.scheduleSuggestion1, t.scheduleSuggestion2, t.scheduleSuggestion3]
                  : [t.breakdownSuggestion1, t.breakdownSuggestion2, t.breakdownSuggestion3]
                ).map((suggestion) => (
                  <button key={suggestion} className="agent-chat-suggestion-chip" onClick={() => setInputText(suggestion)}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={m.role === 'user' ? 'changes-chat-bubble user' : 'changes-chat-bubble system'}>
              {m.attachment_photo_urls?.length > 0 && (
                <div className="changes-chat-attachment-thumbs">
                  {m.attachment_photo_urls.map((url, i) => (
                    <img key={i} src={url} alt="" className="changes-chat-attachment-thumb" />
                  ))}
                </div>
              )}
              <div>{m.content}</div>
              {m.proposed_action?.type === 'regenerate_schedule' && m.proposed_action.affectedScenes?.length > 0 && !m.resolved && (
                <div className="changes-chat-scene-preview">
                  <p className="sidebar-section-note">
                    {m.proposed_action.targetDayNumber > 0
                      ? `${t.movingScenesToDayLabel} ${m.proposed_action.targetDayNumber}:`
                      : t.affectedScenesHeading}
                  </p>
                  <table className="changes-chat-scene-table">
                    <thead>
                      <tr>
                        <th>{t.sceneLabel}</th>
                        <th>{t.intExtLabel}</th>
                        <th>{t.locationLabel}</th>
                        <th>{t.descriptionLabel}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {m.proposed_action.affectedScenes.map((s, i) => (
                        <tr key={i}>
                          <td>{typeof s.episodeIndex === 'number' ? `Ep${s.episodeIndex + 1} ` : ''}Sc{s.sceneNumber}</td>
                          <td>{s.intExt}</td>
                          <td>{s.location}</td>
                          <td>{s.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {m.proposed_action && m.proposed_action.type !== 'none' && !m.resolved && (
                <div className="skip-ahead-controls">
                  <button
                    className="choose-button"
                    onClick={() => handleResolveAction(m.id, 'applied')}
                    disabled={resolvingId === m.id}
                  >
                    {resolvingId === m.id ? t.applyingLabel : t.confirmApplyButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => handleResolveAction(m.id, 'cancelled')}
                    disabled={resolvingId === m.id}
                  >
                    {t.cancelEditButton}
                  </button>
                </div>
              )}
              {m.resolved === 'applied' && (
                <p className="changes-chat-resolved-note">
                  {m.resolvedScheduleSummary ? (
                    <>
                      {t.changesChatAppliedMessage}
                      <br />
                      <span style={{ whiteSpace: 'pre-line' }}>{m.resolvedScheduleSummary}</span>
                    </>
                  ) : (
                    t.changesChatAppliedMessage
                  )}
                </p>
              )}
              {m.resolved === 'cancelled' && <p className="changes-chat-resolved-note">{t.agentChatCancelledNote}</p>}
            </div>
          ))}
          {isSending && (
            <div className="changes-chat-bubble system changes-chat-progress">
              <span className="changes-chat-dot" />
              <span className="changes-chat-dot" />
              <span className="changes-chat-dot" />
            </div>
          )}
          {error && <div className="changes-chat-bubble system">{`${t.changesChatErrorMessage} ${error}`}</div>}
          <div ref={messagesEndRef} />
        </div>
        {attachedFiles.length > 0 && (
          <div className="changes-chat-attachment-preview-list">
            <p className="agent-chat-what-is-this-prompt">{t.whatIsThisPrompt}</p>
            <div className="changes-chat-attachment-chips">
              {attachedFiles.map((file, i) => (
                <div className="changes-chat-attachment-chip" key={i}>
                  {/^image\//.test(file.type) ? (
                    <img src={URL.createObjectURL(file)} alt="" className="changes-chat-attachment-chip-thumb" />
                  ) : (
                    <span className="changes-chat-attachment-chip-icon">{ICONS.upload}</span>
                  )}
                  <span className="changes-chat-attachment-chip-name">{file.name}</span>
                  <button onClick={() => handleRemoveAttachedFileClick(i)} type="button" title={t.removeCostumeSetButton}>
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="changes-chat-input-row">
          <button
            className="changes-chat-attach"
            onClick={() => fileInputRef.current?.click()}
            title={t.agentChatAttachPhotoLabel}
            disabled={isSending}
            type="button"
          >
            {ICONS.upload}
          </button>
          <button
            className="changes-chat-attach"
            onClick={() => setIsCameraOpen(true)}
            title={t.useCameraLabel}
            disabled={isSending}
            type="button"
          >
            {ICONS.camera}
          </button>
          <button
            className="changes-chat-attach"
            onClick={() => documentInputRef.current?.click()}
            title={t.attachDocumentLabel}
            disabled={isSending}
            type="button"
          >
            {ICONS.document}
          </button>
          {/* Mobile browsers reliably show ONLY the photo picker when
              image/* is mixed into the same accept list as document
              extensions — so photos and documents get their own separate
              inputs instead of one combined one. */}
          <input
            type="file"
            accept="image/*"
            multiple
            ref={fileInputRef}
            onChange={handleFileSelected}
            style={{ display: 'none' }}
          />
          <input
            type="file"
            accept="application/pdf,.pdf,application/msword,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"
            multiple
            ref={documentInputRef}
            onChange={handleFileSelected}
            style={{ display: 'none' }}
          />
          <input
            type="text"
            className="changes-chat-input"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleSend()
              }
            }}
            placeholder={attachedFiles.length > 0 ? t.describeAttachmentPlaceholder : t.agentChatInputPlaceholder}
            disabled={isSending}
          />
          <MicButton
            t={t}
            dictationLanguage={dictationLanguage}
            onDictationLanguageChange={onDictationLanguageChange}
            wrapClassName="changes-chat-mic-wrap"
            className="changes-chat-mic"
            title={t.micButtonTitle}
            listeningTitle={t.micButtonListeningTitle}
            onResult={(text) => setInputText((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))}
          />
          <button className="changes-chat-send" onClick={handleSend} disabled={isSending || (!inputText.trim() && attachedFiles.length === 0)}>
            {isSending ? '…' : '↵'}
          </button>
        </div>
      </div>
      {isCameraOpen && (
        <CameraCaptureModal
          t={t}
          multiple
          onCapture={(files) => {
            setAttachedFiles((prev) => [...prev, ...files])
            setIsCameraOpen(false)
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}
    </>
  )
}

// A single at-a-glance status view for the Director (and admin) — what's
// finalized versus still pending, computed entirely server-side from data
// that already exists (crew_members entries, completed shoot-schedule days)
// rather than a separate status flag anyone has to remember to set. The
// moment Production attaches a real actor/location or marks a shoot day
// complete, this view reflects it on its own next load.
function DirectorOverviewPanel({ sceneListId, t, BACKEND_URL }) {
  const [overview, setOverview] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState(null)
  const [isSceneDetailOpen, setIsSceneDetailOpen] = useState(false)

  useEffect(() => {
    if (!sceneListId) return
    let cancelled = false
    setIsLoading(true)
    setError(null)
    fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/director-overview`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return
        if (data.error) {
          setError(data.error)
          return
        }
        setOverview(data)
      })
      .catch(() => {
        if (!cancelled) setError(t.productionStatusLoadError)
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [sceneListId, BACKEND_URL])

  if (!sceneListId) return null

  return (
    <div className="director-overview-panel">
      <h3>{t.directorOverviewHeading}</h3>
      {isLoading && <p className="sidebar-section-note">{t.loadingOverviewLabel}</p>}
      {error && <p className="error-text">{error}</p>}
      {overview && (
        <>
          <div className="director-overview-summary">
            <div className="director-overview-stat">
              <strong>{overview.cast.finalizedCount}/{overview.cast.totalCount}</strong>
              <span>{t.directorOverviewCastLabel}</span>
            </div>
            <div className="director-overview-stat">
              <strong>{overview.locations.finalizedCount}/{overview.locations.totalCount}</strong>
              <span>{t.directorOverviewLocationsLabel}</span>
            </div>
            <div className="director-overview-stat">
              <strong>{overview.scenes.shotCount}/{overview.scenes.totalCount}</strong>
              <span>{t.directorOverviewScenesLabel}</span>
            </div>
            <div className="director-overview-stat">
              <strong>{overview.crewRoster.length}</strong>
              <span>{t.directorOverviewCrewLabel}</span>
            </div>
          </div>

          <div className="director-overview-section">
            <h4>{t.directorOverviewCastLabel}</h4>
            {overview.cast.characters.filter((c) => !c.finalized).length === 0 ? (
              <p className="director-overview-all-done">{t.directorOverviewAllCastFinalized}</p>
            ) : (
              <>
                <p className="director-overview-pending-note">{t.directorOverviewPendingCastNote}</p>
                <div className="director-overview-chip-list">
                  {overview.cast.characters
                    .filter((c) => !c.finalized)
                    .map((c) => (
                      <span key={c.label} className="director-overview-chip pending">
                        {c.label}
                        {c.age ? ` (${c.age}${c.gender && c.gender !== 'Unspecified' ? `, ${genderText(c.gender, t)}` : ''})` : ''}
                      </span>
                    ))}
                </div>
              </>
            )}
          </div>

          <div className="director-overview-section">
            <h4>{t.directorOverviewLocationsLabel}</h4>
            {overview.locations.locations.filter((l) => !l.finalized).length === 0 ? (
              <p className="director-overview-all-done">{t.directorOverviewAllLocationsFinalized}</p>
            ) : (
              <>
                <p className="director-overview-pending-note">{t.directorOverviewPendingLocationsNote}</p>
                <div className="director-overview-chip-list">
                  {overview.locations.locations
                    .filter((l) => !l.finalized)
                    .map((l) => (
                      <span key={l.label} className="director-overview-chip pending">
                        {l.label}
                      </span>
                    ))}
                </div>
              </>
            )}
          </div>

          <div className="director-overview-section">
            <h4>{t.directorOverviewCrewLabel}</h4>
            {overview.crewRoster.length === 0 ? (
              <p className="director-overview-pending-note">{t.directorOverviewNoCrewNote}</p>
            ) : (
              <div className="director-overview-crew-list">
                {overview.crewRoster.map((c, i) => (
                  <div key={i} className="director-overview-crew-row">
                    <strong>{c.name}</strong> — {c.role || t.unspecifiedLabel}
                    {c.contactNumber ? ` (${c.contactNumber})` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="director-overview-section">
            <h4>{t.directorOverviewScenesLabel}</h4>
            <button className="breakdown-action-button" onClick={() => setIsSceneDetailOpen(!isSceneDetailOpen)}>
              {isSceneDetailOpen ? t.hideDetailsButton : t.showDetailsButton}
            </button>
            {isSceneDetailOpen && (
              <div className="director-overview-scene-list">
                {overview.scenes.scenes.map((s, i) => (
                  <div key={i} className={s.shot ? 'director-overview-scene-row shot' : 'director-overview-scene-row pending'}>
                    <span className="director-overview-scene-label">
                      {s.episodeLabel ? `${s.episodeLabel}, ` : ''}
                      {cleanSceneNumber(s.sceneNumber)}
                    </span>
                    <span className="director-overview-scene-oneliner">{s.oneLiner}</span>
                    <span className="director-overview-scene-status">{s.shot ? t.shotLabel : t.pendingLabel}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

// Attaches real-world casting/location info directly onto a single Script
// Breakdown item — an actor's name/phone/photo against one character, or a
// confirmed location name/photo against one location — rather than making
// the user jump to the separate Crew & Cast tab and re-pick from a dropdown.
// The script an artist is sent (the link, the PDF, the Excel file and the WhatsApp message) is written in Odia, whatever language the screen is shown in.
const ARTIST_PACKET_LANGUAGE = 'or'

function InlineCastAttachment({
  category,
  linkKey,
  members,
  onAdd,
  onUpdate,
  onDelete,
  isAdding,
  deletingId,
  updatingId,
  t,
  BACKEND_URL,
  canEdit,
  googleConnected,
  googleContacts,
  isLoadingGoogleContacts,
  onLoadGoogleContacts,
  onAddFromContact,
  sceneListId,
  language,
  projectTitle,
}) {
  const [name, setName] = useState('')
  const [contactNumber, setContactNumber] = useState('')
  const [photoFile, setPhotoFile] = useState(null)
  const [isPickerOpen, setIsPickerOpen] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [editingMemberId, setEditingMemberId] = useState(null)
  const [whatsappSendingId, setWhatsappSendingId] = useState(null)
  const [isCameraOpen, setIsCameraOpen] = useState(false)
  const fileInputRef = useRef(null)

  async function handleSendWhatsApp(member) {
    const phone = normalizePhoneForWhatsApp(member.contactNumber)
    if (!phone) {
      alert(t.invalidPhoneNumberNotice)
      return
    }
    setWhatsappSendingId(member.id)
    try {
      const res = await fetch(
        `${BACKEND_URL}/api/scene-lists/${sceneListId}/character-script/share-link?character=${encodeURIComponent(linkKey)}&lang=${ARTIST_PACKET_LANGUAGE}`
      )
      const data = await res.json()
      if (data.error || !data.url) {
        alert(t.whatsAppShareLinkErrorNotice)
        return
      }
      const message =
        ARTIST_PACKET_LANGUAGE === 'or'
          ? `ନମସ୍କାର ${member.name}! "${linkKey}"${projectTitle ? ` (${projectTitle})` : ''} ଚରିତ୍ର ପାଇଁ ଆପଣଙ୍କର ଦୃଶ୍ୟଗୁଡ଼ିକ ଏଠାରେ ଅଛି। ଦୟାକରି ଏହାକୁ ଦେଖନ୍ତୁ ଏବଂ ପ୍ରସ୍ତୁତ ହେଲେ ଏକ ସେଲ୍ଫ-ଟେପ୍ ଅଡିସନ୍ ପଠାନ୍ତୁ:\n${data.url}`
          : language === 'hi'
            ? `नमस्ते ${member.name}! "${linkKey}"${projectTitle ? ` (${projectTitle})` : ''} किरदार के लिए आपके दृश्य यहाँ हैं। कृपया इन्हें देखें और तैयार होने पर एक सेल्फ-टेप ऑडिशन भेजें:\n${data.url}`
            : `Hi ${member.name}! Here are your scenes as "${linkKey}"${projectTitle ? ` for "${projectTitle}"` : ''}. Please go through them and send a self-tape when you're ready:\n${data.url}`
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank')
    } catch {
      alert(t.whatsAppShareLinkErrorNotice)
    } finally {
      setWhatsappSendingId(null)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!name.trim()) return
    await onAdd(category, { characterName: linkKey, name, contactNumber: category === 'artist' ? contactNumber : null, photoFile })
    setName('')
    setContactNumber('')
    setPhotoFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function handleTogglePicker() {
    if (!isPickerOpen) await onLoadGoogleContacts()
    setIsPickerOpen(!isPickerOpen)
  }

  async function handlePickContact(contact) {
    setIsPickerOpen(false)
    setSearchTerm('')
    await onAddFromContact(category, {
      characterName: linkKey,
      name: contact.name,
      contactNumber: contact.phone,
      photoUrl: contact.photoUrl,
    })
  }

  const filteredContacts = (googleContacts ?? []).filter((c) => c.name.toLowerCase().includes(searchTerm.toLowerCase()))

  return (
    <div className="inline-cast-attachment">
      {members.length > 0 && (
        <div className="crew-member-grid">
          {members.map((member) =>
            editingMemberId === member.id ? (
              <CrewMemberEditForm
                key={member.id}
                member={member}
                t={t}
                showRole={false}
                isSaving={updatingId === member.id}
                onCancel={() => setEditingMemberId(null)}
                onSave={async (updates) => {
                  await onUpdate(member.id, updates)
                  setEditingMemberId(null)
                }}
              />
            ) : (
              <div key={member.id} className="crew-member-card">
                {member.photoUrl ? (
                  <img className="crew-member-photo" src={member.photoUrl} alt={member.name} />
                ) : (
                  <div className="crew-member-photo crew-member-photo-placeholder">{member.name.charAt(0).toUpperCase()}</div>
                )}
                <div className="crew-member-details">
                  <strong>{member.name}</strong>
                  {member.contactNumber && <p>{member.contactNumber}</p>}
                </div>
                {category === 'artist' && member.contactNumber && (
                  <button
                    className="breakdown-action-button whatsapp-send-button"
                    onClick={() => handleSendWhatsApp(member)}
                    disabled={whatsappSendingId === member.id}
                  >
                    {whatsappSendingId === member.id ? t.sendingWhatsAppLabel : t.sendWhatsAppButton}
                  </button>
                )}
                {canEdit && (
                  <div className="crew-member-card-actions">
                    <button className="breakdown-action-button" onClick={() => setEditingMemberId(member.id)}>
                      {t.modifyCrewMemberButton}
                    </button>
                    <button
                      className="breakdown-action-button crew-member-remove"
                      onClick={() => onDelete(member.id)}
                      disabled={deletingId === member.id}
                    >
                      {t.removeCrewMemberButton}
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}
      {canEdit && (
        <form className="crew-add-form inline-cast-form" onSubmit={handleSubmit}>
          <MicInput
            placeholder={category === 'artist' ? t.castingActorNamePlaceholder : t.locationConfirmedNamePlaceholder}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {category === 'artist' && (
            <input type="tel" placeholder={t.crewContactLabel} value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} />
          )}
          <input type="file" accept="image/*" ref={fileInputRef} onChange={(e) => setPhotoFile(e.target.files[0] ?? null)} />
          <button type="button" className="camera-trigger-button" onClick={() => setIsCameraOpen(true)} title={t.useCameraLabel}>
            {ICONS.camera}
          </button>
          {photoFile && <span className="photo-file-selected-note">{photoFile.name}</span>}
          <button className="breakdown-action-button" type="submit" disabled={isAdding || !name.trim()}>
            {t.addCrewMemberButton}
          </button>
          {googleConnected && category === 'artist' && (
            <button type="button" className="breakdown-action-button" onClick={handleTogglePicker}>
              {t.pickFromContactsButton}
            </button>
          )}
        </form>
      )}
      {isCameraOpen && (
        <CameraCaptureModal
          t={t}
          onCapture={(file) => {
            setPhotoFile(file)
            setIsCameraOpen(false)
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}

      {category === 'artist' && (
        <DownloadChoiceButton
          t={t}
          label={t.downloadAuditionSidesButton}
          className="breakdown-pdf-link audition-sides-link"
          title={t.auditionSidesHint}
          pdfUrl={`${BACKEND_URL}/api/scene-lists/${sceneListId}/character-script/export?character=${encodeURIComponent(linkKey)}&lang=${ARTIST_PACKET_LANGUAGE}`}
          excelUrl={`${BACKEND_URL}/api/scene-lists/${sceneListId}/character-script/export-excel?character=${encodeURIComponent(linkKey)}&lang=${ARTIST_PACKET_LANGUAGE}`}
        />
      )}

      {isPickerOpen && (
        <div className="contact-picker">
          <MicInput
            className="contact-picker-search"
            placeholder={t.searchContactsPlaceholder}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            autoFocus
          />
          {isLoadingGoogleContacts ? (
            <p className="sidebar-section-note">{t.loadingContactsLabel}</p>
          ) : filteredContacts.length === 0 ? (
            <p className="sidebar-section-note">{t.noContactsFound}</p>
          ) : (
            <div className="contact-picker-list">
              {filteredContacts.slice(0, 20).map((contact, index) => (
                <button
                  type="button"
                  key={index}
                  className="contact-picker-item"
                  onClick={() => handlePickContact(contact)}
                >
                  {contact.photoUrl ? (
                    <img className="crew-member-photo" src={contact.photoUrl} alt={contact.name} referrerPolicy="no-referrer" />
                  ) : (
                    <div className="crew-member-photo crew-member-photo-placeholder">{contact.name.charAt(0).toUpperCase()}</div>
                  )}
                  <span>{contact.name}{contact.phone ? ` — ${contact.phone}` : ''}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Mirrors the backend's AI_MOVIE_STAGE_ORDER — 'story' is always
// pre-approved by the time the review chain matters, so the UI only ever
// actively generates/reviews the other five.
const AI_MOVIE_STAGE_ORDER = ['story', 'synopsis', 'characterArc', 'threeAct', 'plot', 'screenplay']
const AI_MOVIE_FORWARD_STAGES = ['synopsis', 'characterArc', 'threeAct', 'plot', 'screenplay']

// Walks the chain in order and returns the first stage that still needs
// attention: 'generate' (no content yet) or 'review' (pending approval).
// null once every stage is approved.
function getAiMovieCurrentStage(stageStatus) {
  for (const key of AI_MOVIE_STAGE_ORDER) {
    const s = stageStatus[key]
    if (!s) return { key, mode: 'generate' }
    if (s.status === 'pending') return { key, mode: 'review' }
  }
  return null
}

function App() {
  const importFileInputRef = useRef(null)
  const screenplayFileInputRef = useRef(null)
  const reimportScreenplayFileInputRef = useRef(null)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [isClapboardOpen, setIsClapboardOpen] = useState(false)
  const [language, setLanguage] = useState('en')
  const [concept, setConcept] = useState('')
  const [conceptId, setConceptId] = useState(null)
  // Draft Management: the dashboard overlay, and which draft the open project is
  const [draftDashboard, setDraftDashboard] = useState(null) // { module, projectRef }
  const [currentDraft, setCurrentDraft] = useState(null) // { id, module, projectRef }
  const [aduReviewDraft, setAduReviewDraft] = useState(null) // lets Adu show a revision from the Drafts screen when no draft is open
  const [aduTalkNonce, setAduTalkNonce] = useState(0) // the Speak orb / 💬 badge ask Adu's chat to open
  const [aduPending, setAduPending] = useState(null) // words spoken to the orb, waiting to be put into Adu's chat
  const [aduOpenNonce, setAduOpenNonce] = useState(0) // the "Adu is working on…" bar asks Adu to open
  const [aduRequestId, setAduRequestId] = useState(null) // asks Adu to open a revision that is waiting for review
  const [projectTitle, setProjectTitle] = useState(null)
  const [projectHistory, setProjectHistory] = useState([])
  const [startStage, setStartStage] = useState('idea')
  const [homeChoice, setHomeChoice] = useState(null) // null = the first screen with two choices | 'idea' | 'draft'
  const [skipPastedText, setSkipPastedText] = useState('')
  const [skipRuntimeMinutes, setSkipRuntimeMinutes] = useState(120)
  const [isSkippingAhead, setIsSkippingAhead] = useState(false)
  const [skipJobId, setSkipJobId] = useState(null) // the background job that makes the project (Let's go)
  const [skipRunning, setSkipRunning] = useState(false)
  const [storylines, setStorylines] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [pitchDeck, setPitchDeck] = useState(null)
  const [clapboardBannerUrl, setClapboardBannerUrl] = useState(null)
  const [isGeneratingPitchDeck, setIsGeneratingPitchDeck] = useState(false)

  const [pendingStoryline, setPendingStoryline] = useState(null)
  const [regenerateFeedback, setRegenerateFeedback] = useState('')
  const [reviseFeedback, setReviseFeedback] = useState('')
  const [formatType, setFormatType] = useState('film')
  const [episodeCount, setEpisodeCount] = useState(10)
  const [episodeMinutes, setEpisodeMinutes] = useState(10)
  const [runtimeMinutes, setRuntimeMinutes] = useState(120)
  const [errorMessage, setErrorMessage] = useState(null)
  const [toastMessage, setToastMessage] = useState(null)

  const [showFeedbackForm, setShowFeedbackForm] = useState(false)
  const [feedbackText, setFeedbackText] = useState('')
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false)
  const [isApproving, setIsApproving] = useState(false)

  const [characterSheet, setCharacterSheet] = useState(null)
  const [isGeneratingCharacterSheet, setIsGeneratingCharacterSheet] = useState(false)
  const [isApprovingCharacterSheet, setIsApprovingCharacterSheet] = useState(false)
  const [showCharacterSheetFeedbackForm, setShowCharacterSheetFeedbackForm] = useState(false)
  const [characterSheetFeedbackText, setCharacterSheetFeedbackText] = useState('')
  const [isSubmittingCharacterSheetFeedback, setIsSubmittingCharacterSheetFeedback] = useState(false)

  const [threeActStructure, setThreeActStructure] = useState(null)
  const [isGeneratingStructure, setIsGeneratingStructure] = useState(false)
  const [structureHistory, setStructureHistory] = useState([])
  const [isLockingStructure, setIsLockingStructure] = useState(false)
  const [showStructureFeedbackForm, setShowStructureFeedbackForm] = useState(false)
  const [structureFeedbackText, setStructureFeedbackText] = useState('')
  const [isSubmittingStructureFeedback, setIsSubmittingStructureFeedback] = useState(false)
  const [expandedVersionId, setExpandedVersionId] = useState(null)
  const [expandedVersionContent, setExpandedVersionContent] = useState(null)

  const [bitSheet, setBitSheet] = useState(null)
  const [isGeneratingBitSheet, setIsGeneratingBitSheet] = useState(false)
  const [isApprovingBitSheet, setIsApprovingBitSheet] = useState(false)
  const [showBitSheetFeedbackForm, setShowBitSheetFeedbackForm] = useState(false)
  const [bitSheetFeedbackText, setBitSheetFeedbackText] = useState('')
  const [isSubmittingBitSheetFeedback, setIsSubmittingBitSheetFeedback] = useState(false)

  const [sceneList, setSceneList] = useState(null)
  const [isGeneratingSceneList, setIsGeneratingSceneList] = useState(false)
  const [isApprovingSceneList, setIsApprovingSceneList] = useState(false)
  const [showSceneListFeedbackForm, setShowSceneListFeedbackForm] = useState(false)
  const [sceneListFeedbackText, setSceneListFeedbackText] = useState('')
  const [isSubmittingSceneListFeedback, setIsSubmittingSceneListFeedback] = useState(false)

  const [screenplayScenesByKey, setScreenplayScenesByKey] = useState({})
  const [generatingScreenplayKey, setGeneratingScreenplayKey] = useState(null)
  const [screenplayFeedbackFormKey, setScreenplayFeedbackFormKey] = useState(null)
  const [screenplayFeedbackTextByKey, setScreenplayFeedbackTextByKey] = useState({})
  const [submittingScreenplayFeedbackKey, setSubmittingScreenplayFeedbackKey] = useState(null)
  const [dialogueLanguageByKey, setDialogueLanguageByKey] = useState({})

  const [scriptBreakdown, setScriptBreakdown] = useState(null)
  const [isGeneratingBreakdown, setIsGeneratingBreakdown] = useState(false)
  const breakdownPollCancelRef = useRef(false)
  const [isGeneratingAdSheet, setIsGeneratingAdSheet] = useState(false)
  const [adSheetProgress, setAdSheetProgress] = useState('') // what the AD sheet job is doing right now, in plain words
  const [isApprovingBreakdown, setIsApprovingBreakdown] = useState(false)
  const [showBreakdownFeedbackForm, setShowBreakdownFeedbackForm] = useState(false)
  const [breakdownFeedbackText, setBreakdownFeedbackText] = useState('')
  const [isSubmittingBreakdownFeedback, setIsSubmittingBreakdownFeedback] = useState(false)
  const [reanalyzingCategory, setReanalyzingCategory] = useState(null)
  const [editingBreakdownCategory, setEditingBreakdownCategory] = useState(null)
  const [breakdownCategoryDraft, setBreakdownCategoryDraft] = useState([])
  const [isSavingBreakdownEdits, setIsSavingBreakdownEdits] = useState(false)
  const [expandedBreakdownItems, setExpandedBreakdownItems] = useState({})

  function toggleBreakdownItem(key) {
    setExpandedBreakdownItems((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  // Categories collapse to just their heading by default — only the items
  // inside expand further (per-item, handled by expandedBreakdownItems
  // above), so a long breakdown starts as a short list of category names
  // rather than everything open at once.
  const [expandedBreakdownCategories, setExpandedBreakdownCategories] = useState({})

  function toggleBreakdownCategory(category) {
    setExpandedBreakdownCategories((prev) => ({ ...prev, [category]: !prev[category] }))
  }

  const [expandedScheduleDays, setExpandedScheduleDays] = useState({})
  const [isArtistScheduleExpanded, setIsArtistScheduleExpanded] = useState(false)

  function toggleScheduleDay(dayNumber) {
    setExpandedScheduleDays((prev) => ({ ...prev, [dayNumber]: !prev[dayNumber] }))
  }

  const [crewMembers, setCrewMembers] = useState([])
  const [isAddingCrew, setIsAddingCrew] = useState(false)
  const [crewDeletingId, setCrewDeletingId] = useState(null)
  const [crewUpdatingId, setCrewUpdatingId] = useState(null)
  const [newCastCharacterName, setNewCastCharacterName] = useState('')
  const [isAddingCastCharacter, setIsAddingCastCharacter] = useState(false)
  const [isFindingMissingCharacters, setIsFindingMissingCharacters] = useState(false)
  const [foundMissingCharacters, setFoundMissingCharacters] = useState(null)
  const [isClassifyingCastCategories, setIsClassifyingCastCategories] = useState(false)
  const [isClassifyingEpisodeNumbers, setIsClassifyingEpisodeNumbers] = useState(false)
  const [generatingCostumeRecommendationFor, setGeneratingCostumeRecommendationFor] = useState(null)
  const [approvingCostumeRecommendationFor, setApprovingCostumeRecommendationFor] = useState(null)
  const [editingCostumeSetsFor, setEditingCostumeSetsFor] = useState(null)
  const [costumeSetsDraft, setCostumeSetsDraft] = useState([])
  const [isSavingCostumeSets, setIsSavingCostumeSets] = useState(false)
  const [isExportingProject, setIsExportingProject] = useState(false)

  const [googleConnected, setGoogleConnected] = useState(false)
  const [googleContacts, setGoogleContacts] = useState(null)
  const [isLoadingGoogleContacts, setIsLoadingGoogleContacts] = useState(false)
  const [googleContactsNotice, setGoogleContactsNotice] = useState(null)

  // undefined = still checking; null = not logged in; object = logged in.
  const [currentUser, setCurrentUser] = useState(undefined)
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginError, setLoginError] = useState(null)
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  // Asked once right after login. null = not answered yet (shows the
  // picker). 'movie' = today's existing platform, unchanged. 'ai' = the
  // AI Movie pipeline's own separate UI, built out step by step on later
  // instruction. Not persisted on purpose: a page reload resets this to
  // null, so the picker is always reachable again.
  const [appMode, setAppMode] = useState(null)
  const [modeChoice, setModeChoice] = useState(null) // the mode card mid-animation

  // AI Movie pipeline's first piece: paste anything, one agent identifies
  // which stage of development it represents. Nothing past that is wired
  // up yet — no other sidebar item here does anything.
  const [aiMovieAnalyzeInput, setAiMovieAnalyzeInput] = useState('')
  const [aiMovieAnalyzeStage, setAiMovieAnalyzeStage] = useState(null)
  const [aiMovieScreenplayOnly, setAiMovieScreenplayOnly] = useState(false)
  const [isSendingToAiProduction, setIsSendingToAiProduction] = useState(false)
  const [sendToAiProductionError, setSendToAiProductionError] = useState('')
  const [viewedEpisode, setViewedEpisode] = useState({ index: 0, count: 1 }) // which episode of the script is open (the page below it depends on it)
  const [isAnalyzingAiMovie, setIsAnalyzingAiMovie] = useState(false)
  const [aiMovieAnalyzeError, setAiMovieAnalyzeError] = useState(null)
  // what the project still needs behind the scenes (reported by the server; nothing is started by opening the project)
  const [aiMovieMaintenance, setAiMovieMaintenance] = useState(null)

  // Second piece: "Proceed" works backward from the detected stage and
  // invents whichever earlier layers are missing, never touching the
  // pasted material itself.
  const [aiMovieBackfillResult, setAiMovieBackfillResult] = useState(null)
  const [isBackfillingAiMovie, setIsBackfillingAiMovie] = useState(false)
  const [aiMovieBackfillError, setAiMovieBackfillError] = useState(null)
  const [aiMovieBackfillNote, setAiMovieBackfillNote] = useState(null)
  // The silent asset-extraction agent's output (characters/properties/
  // environments) — saved alongside the project but never rendered here.
  const [aiMovieAssets, setAiMovieAssets] = useState(null)
  const [isSavingAiMovieInterval, setIsSavingAiMovieInterval] = useState(false)
  const [isWritingAiMovieSongSheet, setIsWritingAiMovieSongSheet] = useState(false)
  const [isRunningAiMovieScriptDoctor, setIsRunningAiMovieScriptDoctor] = useState(false)
  // A whole-beat Script Doctor fix, pre-filled and waiting for the user's
  // own Submit (rewriting a whole beat replaces its scenes and dialogue).
  const [aiMovieDoctorBeatFixText, setAiMovieDoctorBeatFixText] = useState(null)

  // Persistence: every AI Movie project is saved to its own database row as
  // you go. null = not saved yet (a fresh, un-analyzed paste).
  const [aiMovieProjectId, setAiMovieProjectId] = useState(null)
  const [aiMovieProjectTitle, setAiMovieProjectTitle] = useState(null)
  const [aiMovieView, setAiMovieView] = useState('editor') // 'editor' | 'allProjects' | 'reference' | a production workspace | a studio view (older names like 'dossier' or 'images' still work)
  // The Production Blueprint is planned and approved by Adu himself now, so it has no screen: old links open the Storyboard Designer (where its shot division now lives).
  const rawProductionView = PRODUCTION_WORKSPACES[aiMovieView] ? aiMovieView : LEGACY_VIEW[aiMovieView] ?? null
  const productionView = rawProductionView === 'blueprint' ? 'storyboardDesigner' : rawProductionView
  const [isSeedingDossierTestProject, setIsSeedingDossierTestProject] = useState(false)
  const [aiMovieProjectList, setAiMovieProjectList] = useState([])
  const [isLoadingAiMovieProjects, setIsLoadingAiMovieProjects] = useState(false)
  const [isSeedingAkhadaProject, setIsSeedingAkhadaProject] = useState(false)
  const [isFillingAkhadaStages, setIsFillingAkhadaStages] = useState(false)
  const [isFillingAkhadaBeatDurations, setIsFillingAkhadaBeatDurations] = useState(false)
  const [aiMovieFillBeatDurationsNote, setAiMovieFillBeatDurationsNote] = useState(null)
  const [aiMovieLanguage, setAiMovieLanguage] = useState('hi')
  const [aiMovieExpandedStages, setAiMovieExpandedStages] = useState({})
  const [isGeneratingAiMovieScreenplayBeat, setIsGeneratingAiMovieScreenplayBeat] = useState(false)
  const [isApprovingAiMovieScreenplayBeat, setIsApprovingAiMovieScreenplayBeat] = useState(false)
  const [aiMovieScreenplayBeatFeedbackText, setAiMovieScreenplayBeatFeedbackText] = useState('')
  const [showAiMovieScreenplayBeatFeedbackForm, setShowAiMovieScreenplayBeatFeedbackForm] = useState(false)
  const [aiMovieScreenplayViewIndex, setAiMovieScreenplayViewIndex] = useState(0)
  const [isRevisingAiMovieScreenplayScene, setIsRevisingAiMovieScreenplayScene] = useState(false)
  const [aiMovieRevisingSceneIndex, setAiMovieRevisingSceneIndex] = useState(null)
  const [aiMovieReviseSceneText, setAiMovieReviseSceneText] = useState('')
  const [isWritingAiMovieDialogue, setIsWritingAiMovieDialogue] = useState(false)
  const [aiMovieDialogueSceneIndex, setAiMovieDialogueSceneIndex] = useState(null)
  const [aiMovieDialogueInstructionText, setAiMovieDialogueInstructionText] = useState('')
  // Write Dialogue's error is shown right under that scene's own button
  // ({ key: "beat-scene", message }) -- it used to go to the bottom of the
  // whole Screenplay section, so a failed request looked like "nothing
  // happens".
  const [aiMovieDialogueError, setAiMovieDialogueError] = useState(null)
  // Screenplay page colour -- white paper or black, like Final Draft's two
  // backdrops (the user's call). Remembered in this browser only.
  const [scriptTheme, setScriptTheme] = useState(() => {
    try {
      return localStorage.getItem('scriptTheme') === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })
  // Which scene the tools panel is showing (step 2 of the redesign), and
  // which way the page last turned -- the page slides in from that side.
  const [aiMovieSelectedSceneIndex, setAiMovieSelectedSceneIndex] = useState(0)
  // Edit mode (like the Movie screenplay): the screenplay area fills the screen; Esc or the button leaves it. The page zoom is shared with Movie.
  const [aiEditMode, setAiEditMode] = useState(false)
  const [showScreenplayDoctor, setShowScreenplayDoctor] = useState(false) // Screenplay Doctor: the whole film
  const [showDialogueDoctor, setShowDialogueDoctor] = useState(false) // Dialogue Doctor: only the dialogue
  const [showScriptDoctor, setShowScriptDoctor] = useState(false) // the one screen for a script doctor's report
  const [aiScriptZoom, setAiScriptZoom] = useState(() => { try { const v = Number(localStorage.getItem('filmybase.scriptZoom')); return v >= 0.5 && v <= 2.5 ? v : 1 } catch { return 1 } })
  const changeAiScriptZoom = (next) => { const v = Math.max(0.5, Math.min(2.5, Math.round(next * 100) / 100)); setAiScriptZoom(v); try { localStorage.setItem('filmybase.scriptZoom', String(v)) } catch { /* private window */ } }
  useEffect(() => {
    if (!aiEditMode) return undefined
    const onKey = (event) => { if (event.key === 'Escape') setAiEditMode(false) }
    document.addEventListener('keydown', onKey)
    document.body.classList.add('is-script-edit-mode')
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('is-script-edit-mode') }
  }, [aiEditMode])
  // Which stage fills the centre screen -- the left menu's Story /
  // Synopsis / ... / Screenplay items work as switches (the user's
  // request) instead of one long column of every stage. null = follow the
  // stage being worked on right now.
  const [aiMovieFocusedStage, setAiMovieFocusedStage] = useState(null)
  // Typing straight into the script (user request). While a scene is being
  // edited, this holds its blocks in the language being read, as plain
  // strings; Submit sends them to the script editor, which fixes grammar
  // and language and writes the other language to match.
  const [aiMovieEditingScene, setAiMovieEditingScene] = useState(null)
  const [isSubmittingAiMovieSceneEdit, setIsSubmittingAiMovieSceneEdit] = useState(false)
  const [aiMovieSceneEditError, setAiMovieSceneEditError] = useState(null)
  const [aiMovieSceneEditFixes, setAiMovieSceneEditFixes] = useState(null)
  const [aiMovieBeatTurnDirection, setAiMovieBeatTurnDirection] = useState('open')
  function selectAiMovieScene(sceneIndex, scrollToIt) {
    setAiMovieSelectedSceneIndex(sceneIndex)
    if (scrollToIt) {
      document.getElementById(`script-scene-${sceneIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
  // jumping to a scene in another group of scenes (from the act list): the scene to select once the group has changed
  const aiMovieJumpScene = useRef(null)
  useEffect(() => {
    setAiMovieSelectedSceneIndex(aiMovieJumpScene.current ?? 0)
    aiMovieJumpScene.current = null
    setAiMovieEditingScene(null)
  }, [aiMovieScreenplayViewIndex])

  // Every click answers with a soft ripple from the point pressed (step 4
  // of the redesign) -- one listener for the whole app, so every button
  // gets it without each one needing its own code. Skipped for people
  // whose system asks for less motion.
  useEffect(() => {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) return undefined
    function handlePointerDown(event) {
      const button = event.target.closest?.('button')
      if (!button || button.disabled) return
      if (getComputedStyle(button).position === 'static') button.classList.add('has-ripple')
      else if (!button.classList.contains('has-ripple')) button.style.overflow = 'hidden'
      const rect = button.getBoundingClientRect()
      const size = Math.max(rect.width, rect.height) * 2
      const ripple = document.createElement('span')
      ripple.className = 'click-ripple'
      ripple.style.width = `${size}px`
      ripple.style.height = `${size}px`
      ripple.style.left = `${event.clientX - rect.left - size / 2}px`
      ripple.style.top = `${event.clientY - rect.top - size / 2}px`
      button.appendChild(ripple)
      ripple.addEventListener('animationend', () => ripple.remove())
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [])
  function changeScriptTheme(mode) {
    setScriptTheme(mode)
    try {
      localStorage.setItem('scriptTheme', mode)
    } catch {
      // Private window or blocked storage: the switch still works for this visit.
    }
  }
  // Beat-wide narration: which beat's box is open, its text, progress
  // ({ scene, total }) while it runs, and any error.
  const [aiMovieNarrationBeatIndex, setAiMovieNarrationBeatIndex] = useState(null)
  const [aiMovieNarrationText, setAiMovieNarrationText] = useState('')
  const [aiMovieNarrationProgress, setAiMovieNarrationProgress] = useState(null)
  const [aiMovieNarrationError, setAiMovieNarrationError] = useState(null)
  const [isExportingAiMovieProject, setIsExportingAiMovieProject] = useState(false)
  const aiMovieImportFileInputRef = useRef(null)

  // Reference material: source content the user hands the agents directly
  // (a real book, or their own character/property/art details) so the
  // backfill and asset-extraction agents stay faithful to it instead of
  // inventing their own. No category picker — a silent agent reads and
  // sorts each piece itself.
  const [aiMovieReferenceFileList, setAiMovieReferenceFileList] = useState([])
  const [aiMovieReferenceText, setAiMovieReferenceText] = useState('')
  const [isAddingAiMovieReferenceText, setIsAddingAiMovieReferenceText] = useState(false)
  const [isUploadingAiMovieReferenceFile, setIsUploadingAiMovieReferenceFile] = useState(false)
  const [aiMovieReferenceError, setAiMovieReferenceError] = useState(null)
  const aiMovieReferenceFileInputRef = useRef(null)
  // Originates a story straight from Reference Material alone, for when
  // nothing's been pasted into the main box yet.
  const [isGeneratingAiMovieFromReference, setIsGeneratingAiMovieFromReference] = useState(false)

  // The step-by-step review chain: Story is always pre-approved by the
  // time this matters (via paste+Proceed or Generate-from-Reference);
  // Synopsis/Plot/Character Arc/Screenplay each generate one at a time,
  // only once the layer before them is approved. Shape matches the
  // backend: { story: {status, feedback}, synopsis: {...}, ... }.
  const [aiMovieStageStatus, setAiMovieStageStatus] = useState({})
  // who/what approved each stage, in plain words (from the server): recorded, assumed (old project), by an automatic worker, imported, copied, ...
  const [aiMovieStageApprovals, setAiMovieStageApprovals] = useState({})
  const [isGeneratingAiMovieStage, setIsGeneratingAiMovieStage] = useState(false)
  const [isApprovingAiMovieStage, setIsApprovingAiMovieStage] = useState(false)
  const [showAiMovieStageFeedbackForm, setShowAiMovieStageFeedbackForm] = useState(false)
  const [aiMovieStageFeedbackText, setAiMovieStageFeedbackText] = useState('')
  const [aiMovieStageError, setAiMovieStageError] = useState(null)

  const [showManageUsers, setShowManageUsers] = useState(false)
  const [workDetails, setWorkDetails] = useState(null) // admin: { userId, episodes, recent } of the writer whose "Work details" is open
  const [users, setUsers] = useState([])
  const [newUserName, setNewUserName] = useState('')
  const [newUserUsername, setNewUserUsername] = useState('')
  const [newUserPassword, setNewUserPassword] = useState('')
  const [newUserRole, setNewUserRole] = useState('production_manager')
  const [newUserConceptId, setNewUserConceptId] = useState('')
  const [isCreatingUser, setIsCreatingUser] = useState(false)
  const [userManagementError, setUserManagementError] = useState(null)

  const [shootSchedule, setShootSchedule] = useState(null)
  const [isGeneratingSchedule, setIsGeneratingSchedule] = useState(false)
  const [isApprovingSchedule, setIsApprovingSchedule] = useState(false)
  const [showScheduleFeedbackForm, setShowScheduleFeedbackForm] = useState(false)
  const [scheduleFeedbackText, setScheduleFeedbackText] = useState('')
  const [isSubmittingScheduleFeedback, setIsSubmittingScheduleFeedback] = useState(false)
  const [characterAvailability, setCharacterAvailability] = useState({})
  const [locationAvailability, setLocationAvailability] = useState({})
  const [scheduleStartDate, setScheduleStartDate] = useState(defaultTentativeStartDate())
  const [scheduleTargetDays, setScheduleTargetDays] = useState(10)
  const [scheduleSpecialInstructions, setScheduleSpecialInstructions] = useState('')
  const [markingShotDayNumber, setMarkingShotDayNumber] = useState(null)
  const [shotSceneSelections, setShotSceneSelections] = useState({})

  const [editingSceneKey, setEditingSceneKey] = useState(null)
  const [editSceneCostume, setEditSceneCostume] = useState('')
  const [editSceneProperties, setEditSceneProperties] = useState('')
  const [editSceneAdRemark, setEditSceneAdRemark] = useState('')
  const [isSavingSceneEdit, setIsSavingSceneEdit] = useState(false)

  function handleStartSceneEditClick(ref) {
    setEditingSceneKey(`${ref.episodeIndex ?? ''}-${ref.sceneIndex}`)
    setEditSceneCostume(ref.costume || '')
    setEditSceneProperties(ref.properties || '')
    setEditSceneAdRemark(ref.adRemark || '')
  }

  async function handleSaveSceneEditClick(ref) {
    setIsSavingSceneEdit(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/edit-scene`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeIndex: typeof ref.episodeIndex === 'number' ? ref.episodeIndex : null,
          sceneIndex: ref.sceneIndex,
          costume: editSceneCostume,
          properties: editSceneProperties,
          adRemark: editSceneAdRemark,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSavingSceneEdit(false)
        return
      }

      setShootSchedule(data)
      if (data.breakdown) setScriptBreakdown(data.breakdown)
      setEditingSceneKey(null)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSavingSceneEdit(false)
  }
  const [shotCompletionNote, setShotCompletionNote] = useState('')
  const [isRecordingShotDay, setIsRecordingShotDay] = useState(false)
  const [dayCompletionReportText, setDayCompletionReportText] = useState('')
  const [isParsingDayCompletion, setIsParsingDayCompletion] = useState(false)
  const [dayCompletionParseResult, setDayCompletionParseResult] = useState(null)
  const [extraSceneReportText, setExtraSceneReportText] = useState('')
  const [extraSceneSelections, setExtraSceneSelections] = useState({})
  const [isPreparingNextDays, setIsPreparingNextDays] = useState(false)

  const [activeAgent, setActiveAgent] = useState('story')
  // Which section the AD last clicked to in the sidebar nav — the chat's
  // own stage follows this instead of defaulting to whichever of
  // schedule/breakdown happens to exist, so a question asked while looking
  // at the Script Breakdown page (e.g. about a costume recommendation)
  // doesn't silently get answered/applied against the Shoot Schedule
  // because a schedule also happens to exist. Null until the AD actually
  // clicks one of those two nav items this session.
  const [chatFocusStage, setChatFocusStage] = useState(null)
  const [openChangesChatSignal, setOpenChangesChatSignal] = useState(0)
  const [clearDraftHistorySignal, setClearDraftHistorySignal] = useState(0)
  const [dictationLanguage, setDictationLanguage] = useState(() => {
    try {
      return localStorage.getItem('filmmaking-app:dictationLanguage') || 'en'
    } catch {
      return 'en'
    }
  })

  function handleDictationLanguageChange(nextLanguage) {
    setDictationLanguage(nextLanguage)
    try {
      localStorage.setItem('filmmaking-app:dictationLanguage', nextLanguage)
    } catch {
      // per-viewer convenience only
    }
  }
  const [projectType, setProjectType] = useState('story')
  const [masterProjectList, setMasterProjectList] = useState([])
  const [isLoadingMasterList, setIsLoadingMasterList] = useState(false)
  const [selectedMasterProjectIds, setSelectedMasterProjectIds] = useState(() => new Set())
  const [isBulkDeletingProjects, setIsBulkDeletingProjects] = useState(false)
  const [importScreenplayText, setImportScreenplayText] = useState('')
  const [isImportingScreenplay, setIsImportingScreenplay] = useState(false)
  const [isImportingScreenplayFile, setIsImportingScreenplayFile] = useState(false)
  const productionUploadRef = useRef(null)
  const [isUploadingProductionScreenplay, setIsUploadingProductionScreenplay] = useState(false)
  const [showNewProductionImport, setShowNewProductionImport] = useState(false) // a project that already has its screenplay: start ANOTHER production project from a file
  const [showReimportForm, setShowReimportForm] = useState(false)
  const [reimportScreenplayText, setReimportScreenplayText] = useState('')
  const [isReimportingScreenplay, setIsReimportingScreenplay] = useState(false)
  const [reimportResult, setReimportResult] = useState(null)

  const t = LABELS[language] ?? LABELS.en
  // Mirrors the backend's requireRole checks — hiding a control here is
  // purely UX (the real enforcement is server-side), so a director never
  // sees an Edit/Generate button that would just 403 if clicked, and a
  // production manager never sees an Approve button for work they did
  // themselves.
  // A "Production only" login (role 'production') works alone on screenplays
  // it uploads itself, so it imports, edits and approves its own production
  // work — and sees nothing outside Production Management.
  const isProductionOnly = currentUser?.role === 'production'
  // A "Screenplay writer" login: the Story & Screenplay tools of ONE assigned project, opened straight at the screenplay where he stopped.
  const isIndependentWriter = currentUser?.role === 'independent_writer'
  const isScreenplayWriter = isWriterRole(currentUser?.role)
  // A screenplay writer's login starts with Odia (Akruti layout) typing already switched on
  useEffect(() => {
    if (isScreenplayWriter) window.dispatchEvent(new Event('filmybase:odia-on'))
  }, [isScreenplayWriter])
  const hasStoryAccess = currentUser?.role === 'admin' || isScreenplayWriter
  const canEditProduction = currentUser?.role === 'admin' || currentUser?.role === 'production_manager' || isProductionOnly
  const canReviewProduction = currentUser?.role === 'admin' || currentUser?.role === 'director' || isProductionOnly
  // Narrower than canEditProduction: importing/analyzing a script is a
  // one-time curation step, not ongoing production work — a per-project
  // team account keeps Crew & Cast and Shoot Schedule generation, but only
  // the admin can import a new screenplay or re-run/edit the breakdown, so
  // a team can't repurpose the analysis pipeline for something else.
  const canAnalyzeScript = currentUser?.role === 'admin' || isProductionOnly
  // an Independent Writer is NOT tied to one project: he starts and works on his own
  const isScopedToOneProject = currentUser?.role !== 'admin' && !isIndependentWriter

  function buildFormatObject() {
    if (formatType === 'series' || formatType === 'vertical') {
      return { type: formatType, episodeCount: Number(episodeCount), episodeMinutes: Number(episodeMinutes) }
    }
    return { type: 'film', runtimeMinutes: Number(runtimeMinutes) }
  }

  async function loadStructureHistory(pitchDeckId) {
    const response = await fetch(`${BACKEND_URL}/api/three-act-structure/history?pitchDeckId=${pitchDeckId}`)
    const data = await response.json()
    setStructureHistory(data)
  }

  async function fetchScreenplayScenesMap(sceneListId) {
    const response = await fetch(`${BACKEND_URL}/api/screenplay/scenes?sceneListId=${sceneListId}`)
    const data = await response.json()
    const map = {}
    data.forEach((scene) => {
      map[screenplayKey(scene.episodeIndex, scene.sceneIndex)] = scene
    })
    return map
  }

  async function loadScreenplayScenes(sceneListId) {
    setScreenplayScenesByKey(await fetchScreenplayScenesMap(sceneListId))
  }

  // After a scene is added or deleted every later scene has a new position,
  // so the scene list and the written scenes are swapped in together (never
  // a moment where a heading sits over the wrong scene's script).
  async function applySceneListChange(content) {
    const map = await fetchScreenplayScenesMap(sceneList.id)
    setSceneList((prev) => ({ ...prev, ...content }))
    setScreenplayScenesByKey(map)
  }

  async function loadCrewMembers(sceneListId) {
    if (isWriterRole(currentUser?.role)) return // crew is Production Management, not his
    const response = await fetch(`${BACKEND_URL}/api/crew?sceneListId=${sceneListId}`)
    if (!response.ok) return
    setCrewMembers(await response.json())
  }

  async function handleAddCrewMember(category, { characterName, name, role, contactNumber, photoFile }) {
    if (!name.trim()) return

    setIsAddingCrew(true)
    setErrorMessage(null)

    try {
      const formData = new FormData()
      formData.append('sceneListId', sceneList.id)
      formData.append('category', category)
      if (characterName) formData.append('characterName', characterName)
      formData.append('name', name)
      if (role) formData.append('role', role)
      if (contactNumber) formData.append('contactNumber', contactNumber)
      if (photoFile) formData.append('photo', photoFile)

      const response = await fetch(`${BACKEND_URL}/api/crew`, { method: 'POST', body: formData })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsAddingCrew(false)
        return
      }

      setCrewMembers((prev) => [...prev, data])
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsAddingCrew(false)
  }

  async function handleUpdateCrewMember(id, { name, role, contactNumber, photoFile }) {
    setCrewUpdatingId(id)
    setErrorMessage(null)

    try {
      const formData = new FormData()
      formData.append('name', name)
      if (role != null) formData.append('role', role)
      if (contactNumber != null) formData.append('contactNumber', contactNumber)
      if (photoFile) formData.append('photo', photoFile)

      const response = await fetch(`${BACKEND_URL}/api/crew/${id}`, { method: 'PATCH', body: formData })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setCrewUpdatingId(null)
        return
      }

      setCrewMembers((prev) => prev.map((member) => (member.id === id ? data : member)))
    } catch {
      setErrorMessage(t.genericError)
    }

    setCrewUpdatingId(null)
  }

  async function handleDeleteCrewMember(id) {
    setCrewDeletingId(id)
    try {
      await fetch(`${BACKEND_URL}/api/crew/${id}`, { method: 'DELETE' })
      setCrewMembers((prev) => prev.filter((member) => member.id !== id))
    } catch {
      setErrorMessage(t.genericError)
    }
    setCrewDeletingId(null)
  }

  async function loadProjectList() {
    const response = await fetch(`${BACKEND_URL}/api/concepts`)
    const data = await response.json()
    // A 401/403 response body is {error: "..."} — not an array. Setting
    // that directly into projectHistory crashed the whole app the next
    // time anything did projectHistory.filter(...), with no error boundary
    // to catch it. A session that expired mid-use (or any other auth hiccup)
    // should just leave the existing list showing, not blank the app.
    if (!response.ok || !Array.isArray(data)) return
    setProjectHistory(data)
  }

  async function loadMasterProjectList() {
    setIsLoadingMasterList(true)
    const response = await fetch(`${BACKEND_URL}/api/projects/master-list`)
    if (response.ok) {
      setMasterProjectList(await response.json())
    }
    setIsLoadingMasterList(false)
  }

  // ---- Draft Management ----
  // Opening a project shows its Draft Dashboard (admin); "Continue" resumes the draft at its saved stage.
  async function openProjectEntry(module, id) {
    if (currentUser?.role !== 'admin') {
      if (module === 'film') loadProject(id)
      else loadAiMovieProject(id)
      return
    }
    let openLast = false
    try { openLast = localStorage.getItem(OPEN_LAST_KEY) === '1' } catch { /* per-browser convenience */ }
    if (openLast) {
      try {
        const d = await fetchProjectDrafts(module, id)
        if (d) {
          const last = d.drafts.find((x) => x.id === d.activeDraftId && x.status !== 'archived') ?? d.drafts.find((x) => x.status !== 'archived')
          if (last) { continueDraft(last); return }
        }
      } catch { /* fall through to the dashboard */ }
    }
    setDraftDashboard({ module, projectRef: id })
  }

  // The Drafts screen of a project, always — even when "open the last draft directly" is on (that setting skips it when a project is clicked).
  function openDraftsScreen(module, id) { setIsSidebarOpen(false); setDraftDashboard({ module, projectRef: id }) }

  // If the drafts service is unavailable, the project must still open exactly as it always did.
  async function openProjectDirect({ module, projectRef }) {
    setDraftDashboard(null)
    setIsSidebarOpen(false)
    if (module === 'film') { setActiveAgent('story'); await loadProject(projectRef) }
    else { await loadAiMovieProject(projectRef); setAiMovieView('editor') }
  }

  async function continueDraft(draft) {
    setDraftDashboard(null)
    setIsSidebarOpen(false)
    const ctx = draft.resumeContext ?? {}
    if (draft.module === 'film') {
      setActiveAgent('story')
      await loadProject(draft.projectRef)
      // loadProject resets the stage focus, so the saved stage is applied just after it
      if (ctx.focused && draft.currentStage) setTimeout(() => setMovieFocusedStage(draft.currentStage), 350)
    } else {
      await loadAiMovieProject(draft.projectRef)
      setAiMovieView('editor')
      if (ctx.focused && draft.currentStage) setTimeout(() => setAiMovieFocusedStage(draft.currentStage), 350)
      if (Number.isInteger(ctx.beat)) setTimeout(() => setAiMovieScreenplayViewIndex(ctx.beat), 400)
    }
  }

  // Adu IS the Auto Screenplay Agent: his panel has a "This project" tab. He is told where you are and what text you selected.
  function agentContext() {
    if (!currentDraft) return {}
    if (currentDraft.module === 'film') {
      const stage = movieFocusedStage ?? movieCurrentStage
      return { stage, stageLabel: stage, view: activeAgent }
    }
    const stage = aiMovieFocusedStage ?? getAiMovieCurrentStage(aiMovieStageStatus)?.key ?? 'screenplay'
    return { stage, stageLabel: aiMovieView && aiMovieView !== 'editor' ? aiMovieView : stage, view: aiMovieView, beat: aiMovieScreenplayViewIndex, scene: aiMovieSelectedSceneIndex }
  }
  // After the agent changes the open draft: reload it without throwing away where you were (stage focus, production workspace).
  async function refreshOpenDraft() {
    if (!currentDraft) return
    const film = currentDraft.module === 'film'
    const keepStage = film ? movieFocusedStage : aiMovieFocusedStage
    const keepView = aiMovieView
    if (film) await loadProject(currentDraft.projectRef)
    else { await loadAiMovieProject(currentDraft.projectRef); setAiMovieView(keepView) }
    if (keepStage) setTimeout(() => (film ? setMovieFocusedStage(keepStage) : setAiMovieFocusedStage(keepStage)), 350)
  }
  async function handleAgentOpen(what, extra) {
    if (what === 'dashboard' || what === 'compare') { setDraftDashboard({ module: currentDraft.module, projectRef: currentDraft.projectRef }); return }
    if (what === 'continue') { await continueDraft({ ...currentDraft, projectRef: currentDraft.projectRef, resumeContext: {}, currentStage: null }); return }
    if (what === 'open-new') { await continueDraft({ module: extra.module, projectRef: extra.projectRef, resumeContext: {}, currentStage: 'idea' }); return }
    if (what === 'open') {
      const d = await fetch(`${BACKEND_URL}/api/drafts/requests/${extra}`).then((r) => r.json()).catch(() => null)
      // works for a draft that is still being made too (it is offline in the list, but its project already exists)
      if (d?.draft?.projectRef) await continueDraft({ id: d.draft.id, module: d.draft.module, projectRef: d.draft.projectRef, resumeContext: {}, currentStage: null })
    }
  }

  const aduDraftCtx = { openAduNonce: aduOpenNonce, openTalkNonce: aduTalkNonce, pendingMessage: aduPending, onPendingSent: () => setAduPending(null), onSendToChat: (text) => { setAduPending(text); setAduTalkNonce((n) => n + 1) }, openLinked: (d) => continueDraft({ id: d.id, module: d.module, projectRef: d.projectRef, resumeContext: {}, currentStage: null }), openDrafts: currentDraft ? () => setDraftDashboard({ module: currentDraft.module, projectRef: currentDraft.projectRef }) : null, draft: currentDraft ?? aduReviewDraft, onAduClosed: () => setAduReviewDraft(null), getContext: agentContext, onOpenDraft: handleAgentOpen, onApplied: refreshOpenDraft, openRequestId: aduRequestId, language: aiMovieLanguage }

  // Which draft is the open project? (Every existing project is Draft 1 automatically.)
  useEffect(() => {
    const module = appMode === 'ai' ? 'ai_movie' : 'film'
    const ref = module === 'film' ? conceptId : aiMovieProjectId
    if (!ref || currentUser?.role !== 'admin') { setCurrentDraft(null); return undefined }
    let cancelled = false
    fetchProjectDrafts(module, ref)
      .catch(() => null)
      .then((d) => {
        const mine = d?.drafts?.find((x) => x.projectRef === ref)
        if (!cancelled && mine) {
          setCurrentDraft({ id: mine.id, module, projectRef: ref, title: mine.title, status: mine.status })
          // opening a project makes it the most recently worked-on one: the list moves it to the top
          fetch(`${BACKEND_URL}/api/drafts/${mine.id}/resume`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
            .then(() => { if (!cancelled) { if (module === 'film') loadProjectList(); else loadAiMovieProjectList() } })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [appMode, conceptId, aiMovieProjectId, currentUser?.role])

  function handleOpenMasterProjectClick(project) {
    setIsSidebarOpen(false)
    setActiveAgent(project.projectType === 'production' ? 'production' : 'story')
    if (project.projectType === 'production') loadProject(project.id)
    else openProjectEntry('film', project.id)
  }

  // Unlike handleRenameProjectClick (which only ever renames whichever
  // project is currently loaded, via conceptId), this renames ANY project
  // listed here directly — no need to open it first.
  async function handleRenameMasterProjectClick(project) {
    const nextTitle = window.prompt(t.renameProjectPrompt, project.title)
    if (nextTitle === null) return

    const trimmed = nextTitle.trim()
    const response = await fetch(`${BACKEND_URL}/api/concepts/${project.id}/title`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: trimmed || null }),
    })
    if (!response.ok) return

    if (project.id === conceptId) {
      const data = await response.json()
      setProjectTitle(data.title)
    }
    loadMasterProjectList()
    loadProjectList()
  }

  async function handleDeleteMasterProjectClick(project) {
    if (!window.confirm(t.deleteProjectConfirm)) return

    await fetch(`${BACKEND_URL}/api/concepts/${project.id}`, { method: 'DELETE' })

    if (project.id === conceptId) {
      handleNewIdeaClick()
    }
    loadMasterProjectList()
    loadProjectList()
  }

  function toggleMasterProjectSelected(projectId) {
    setSelectedMasterProjectIds((current) => {
      const next = new Set(current)
      if (next.has(projectId)) {
        next.delete(projectId)
      } else {
        next.add(projectId)
      }
      return next
    })
  }

  async function handleBulkDeleteMasterProjectsClick() {
    const ids = [...selectedMasterProjectIds]
    if (ids.length === 0) return
    if (!window.confirm(t.bulkDeleteProjectsConfirm(ids.length))) return

    setIsBulkDeletingProjects(true)
    try {
      await Promise.all(ids.map((id) => fetch(`${BACKEND_URL}/api/concepts/${id}`, { method: 'DELETE' })))
    } finally {
      if (ids.includes(conceptId)) {
        handleNewIdeaClick()
      }
      setSelectedMasterProjectIds(new Set())
      setIsBulkDeletingProjects(false)
      loadMasterProjectList()
      loadProjectList()
    }
  }

  // A breakdown analyzed before cast tiers/episode numbers existed can be
  // fixed in the background (triggerScriptBreakdownAutoBackfill on the
  // backend), but only after the owner presses the button (see below).
  // Once it is running, this polls quietly until it finishes, so the fix
  // becomes visible without a refresh.
  // Opening a project no longer starts the cast-tier / episode-number AI work by itself: the page reports that it is missing
  // ('available'), and this runs only when the owner presses the button.
  async function startScriptBreakdownBackfill() {
    if (!scriptBreakdown?.id) return
    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/auto-backfill`, { method: 'POST' })
      if (!response.ok) return
      const started = await response.json()
      setScriptBreakdown((prev) => ({ ...prev, autoBackfillStatus: started.autoBackfillStatus }))
      if (conceptId && (started.autoBackfillStatus === 'in_progress' || started.autoBackfillStatus === 'retrying_after_failure')) pollForAutoBackfill(conceptId)
    } catch {
      // the note and button stay, so it can be pressed again
    }
  }

  async function pollForAutoBackfill(id) {
    const pollIntervalMs = 10000
    const maxAttempts = 60 // 10 minutes

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))

      try {
        const response = await fetch(`${BACKEND_URL}/api/concepts/${id}/full`)
        if (!response.ok) continue
        const data = await response.json()
        const status = data.scriptBreakdown?.autoBackfillStatus
        if (status === 'in_progress' || status === 'retrying_after_failure') continue

        setScriptBreakdown(data.scriptBreakdown)
        return
      } catch {
        // a single missed poll isn't fatal — just try again next tick
      }
    }
  }

  // Loads exactly one project's full chain by its concept id — never "whatever's newest
  // anywhere," which was the root cause of the app appearing to randomly jump projects.
  async function loadProject(id) {
    setIsSidebarOpen(false)
    const response = await fetch(`${BACKEND_URL}/api/concepts/${id}/full`)
    if (!response.ok) return
    const data = await response.json()

    setConceptId(data.conceptId)
    setConcept(data.concept)
    setProjectTitle(data.title)
    setStorylines(data.storylines)
    setPendingStoryline(null)
    setRegenerateFeedback('')
    setReviseFeedback('')
    setErrorMessage(null)
    setProjectType(data.projectType ?? 'story')
    setActiveAgent(data.projectType === 'production' ? 'production' : 'story')
    setClapboardBannerUrl(data.clapboardBannerUrl ?? null)

    setPitchDeck(data.pitchDeck)
    setShowFeedbackForm(false)
    setFeedbackText('')

    setCharacterSheet(data.characterSheet)
    setShowCharacterSheetFeedbackForm(false)
    setCharacterSheetFeedbackText('')

    setThreeActStructure(data.threeActStructure)
    setStructureHistory([])
    setShowStructureFeedbackForm(false)
    setStructureFeedbackText('')
    setExpandedVersionId(null)
    setExpandedVersionContent(null)
    if (data.threeActStructure) {
      loadStructureHistory(data.pitchDeck.id)
    }

    setBitSheet(data.bitSheet)
    setShowBitSheetFeedbackForm(false)
    setBitSheetFeedbackText('')

    setSceneList(data.sceneList)
    setShowSceneListFeedbackForm(false)
    setSceneListFeedbackText('')
    setScreenplayScenesByKey({})
    setScreenplayFeedbackFormKey(null)
    setScreenplayFeedbackTextByKey({})
    if (data.sceneList && data.sceneList.status === 'approved') {
      loadScreenplayScenes(data.sceneList.id)
    }

    setCrewMembers([])
    if (data.sceneList) {
      loadCrewMembers(data.sceneList.id)
    }

    setScriptBreakdown(data.scriptBreakdown)
    setShowBreakdownFeedbackForm(false)
    setBreakdownFeedbackText('')
    setEditingBreakdownCategory(null)
    setBreakdownCategoryDraft([])
    if (data.scriptBreakdown?.autoBackfillStatus === 'in_progress' || data.scriptBreakdown?.autoBackfillStatus === 'retrying_after_failure') {
      pollForAutoBackfill(id)
    }

    setShootSchedule(data.shootSchedule)
    setShowScheduleFeedbackForm(false)
    setScheduleFeedbackText('')
    setCharacterAvailability({})
    setLocationAvailability({})
    setScheduleStartDate(data.shootSchedule?.availability?.startDate ?? defaultTentativeStartDate())
    setScheduleTargetDays(data.shootSchedule?.targetDays ?? 10)

    localStorage.setItem(CURRENT_CONCEPT_STORAGE_KEY, String(id))
  }

  useEffect(() => {
    fetch(`${BACKEND_URL}/api/auth/me`)
      .then((res) => res.json())
      .then((data) => {
        if (!data) saveSessionToken(null) // an expired login: forget its token
        setCurrentUser(data)
        // A restored session (page reload) needs this too, not just a
        // fresh login — otherwise a director's browser defaults to the
        // 'story' agent (its initial state) and Story & Screenplay's
        // content renders even though its nav entry is hidden.
        if (data && data.role !== 'admin') setActiveAgent(isWriterRole(data.role) ? 'story' : 'production')
      })
      .catch(() => setCurrentUser(null))
  }, [])

  async function handleLoginSubmit(e) {
    e.preventDefault()
    setIsLoggingIn(true)
    setLoginError(null)

    try {
      saveSessionToken(null) // a fresh login starts without an old token
      const response = await fetch(`${BACKEND_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: loginUsername, password: loginPassword, returnToken: true }),
      })
      const { sessionToken, ...data } = await response.json()

      if (!response.ok) {
        setLoginError(data.error || t.genericError)
        setIsLoggingIn(false)
        return
      }

      // does this browser keep the login cookie? If not, the token is kept and sent in a header (see the top of this file)
      const cookieWorks = await fetch(`${BACKEND_URL}/api/auth/me`).then((r) => r.json()).catch(() => null)
      if (!cookieWorks && sessionToken) saveSessionToken(sessionToken)

      setCurrentUser(data)
      setLoginPassword('')
      if (data.role !== 'admin') setActiveAgent(isWriterRole(data.role) ? 'story' : 'production')
    } catch {
      setLoginError(t.genericError)
    }

    setIsLoggingIn(false)
  }

  async function handleLogoutClick() {
    await fetch(`${BACKEND_URL}/api/auth/logout`, { method: 'POST' })
    saveSessionToken(null)
    setCurrentUser(null)
    localStorage.removeItem(CURRENT_CONCEPT_STORAGE_KEY)
  }

  // `override` ({ text, forceStage }) is used by "Import screenplay"; a plain click passes the click event instead.
  async function handleAnalyzeAiMovieClick(override) {
    const text = typeof override?.text === 'string' ? override.text : aiMovieAnalyzeInput
    let analyzed = null
    setIsAnalyzingAiMovie(true)
    setAiMovieAnalyzeError(null)
    setAiMovieAnalyzeStage(null)
    setAiMovieBackfillResult(null)
    setAiMovieBackfillError(null)
    setAiMovieBackfillNote(null)
    setAiMovieAssets(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/analyze-stage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: text, projectId: aiMovieProjectId, forceStage: override?.forceStage }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieAnalyzeError(data.error || t.genericError)
      } else {
        analyzed = data
        setAiMovieAnalyzeStage(data.stage)
        setAiMovieProjectId(data.projectId)
        localStorage.setItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY, String(data.projectId))
      }
    } catch {
      setAiMovieAnalyzeError(t.genericError)
    }

    setIsAnalyzingAiMovie(false)
    return analyzed
  }

  // Film -> AI Production: the finished Film screenplay is copied into AI Movies as a locked screenplay,
  // then Adu analyses it (story behind it, artists/characters, environments, props).
  async function handleSendForAiProduction(sceneListId) {
    setIsSendingToAiProduction(true)
    setSendToAiProductionError('')
    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneListId}/send-to-ai-production`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || t.genericError)
      // The screenplay is final: nothing is rewritten and no story is rebuilt behind it. Straight to the Storyboard Designer.
      setAppMode('ai')
      await loadAiMovieProject(data.projectId)
      setAiMovieView('storyboardDesigner')
    } catch (e) {
      setSendToAiProductionError(e.message)
    }
    setIsSendingToAiProduction(false)
  }

  // "Import screenplay (PDF / Word)": the text is a finished screenplay, so skip the question
  // "which stage is this?", save it as the project, and let Adu fill the stages behind it.
  async function handleImportedScreenplay(text) {
    const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/from-screenplay`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || 'Could not save the screenplay. Please try again.')
    // The uploaded screenplay IS the project: no Story Bible, no story rebuilt behind it. Straight to the Storyboard Designer.
    await loadAiMovieProject(data.projectId)
    setAiMovieView('storyboardDesigner')
  }

  async function handleAiMovieProceedClick(override) {
    const text = typeof override?.text === 'string' ? override.text : aiMovieAnalyzeInput
    const stage = override?.stage ?? aiMovieAnalyzeStage
    const projectId = override?.projectId ?? aiMovieProjectId
    setAiMovieBackfillError(null)
    setAiMovieBackfillNote(null)
    setAiMovieBackfillResult(null)
    setAiMovieAssets(null)

    if (stage === 'other') {
      setAiMovieBackfillNote(t.aiMovieBackfillNoteOther)
      return
    }
    if (stage === 'concept' || stage === 'story') {
      setAiMovieBackfillNote(t.aiMovieBackfillNoteEarliest)
      return
    }

    setIsBackfillingAiMovie(true)

    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: text, stage, projectId }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieBackfillError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult(data.backfill)
        // Saved silently alongside the project — never rendered here.
        setAiMovieAssets(data.assets)
        setAiMovieStageStatus(data.stageStatus ?? {}); setAiMovieStageApprovals(data.stageApprovals ?? {})
        if (data.backfill?.story?.title) setAiMovieProjectTitle(data.backfill.story.title.en)
      }
    } catch {
      setAiMovieBackfillError(t.genericError)
    }

    setIsBackfillingAiMovie(false)
  }

  function resetAiMovieEditorState() {
    setAiMovieScreenplayOnly(false)
    setAiMovieAnalyzeInput('')
    setAiMovieAnalyzeStage(null)
    setAiMovieAnalyzeError(null)
    setAiMovieBackfillResult(null)
    setAiMovieBackfillError(null)
    setAiMovieBackfillNote(null)
    setAiMovieAssets(null)
    setAiMovieProjectId(null)
    localStorage.removeItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY)
    setAiMovieProjectTitle(null)
    setAiMovieReferenceFileList([])
    setAiMovieReferenceText('')
    setAiMovieReferenceError(null)
    setAiMovieStageStatus({}); setAiMovieStageApprovals({})
    setShowAiMovieStageFeedbackForm(false)
    setAiMovieStageFeedbackText('')
    setAiMovieStageError(null)
    setAiMovieExpandedStages({})
    setShowAiMovieScreenplayBeatFeedbackForm(false)
    setAiMovieScreenplayBeatFeedbackText('')
    setAiMovieScreenplayViewIndex(0)
  }

  function handleAiMovieNewIdeaClick() {
    resetAiMovieEditorState()
    setAiMovieView('editor')
  }

  async function loadAiMovieProjectList() {
    setIsLoadingAiMovieProjects(true)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects`)
      if (response.ok) setAiMovieProjectList(await response.json())
    } catch {
      // The list staying empty/stale here is a minor inconvenience, not
      // worth a whole error banner over.
    }
    setIsLoadingAiMovieProjects(false)
  }

  async function handleDeleteAiMovieProjectClick(project) {
    if (!window.confirm(t.aiMovieDeleteProjectConfirm)) return

    await fetch(`${BACKEND_URL}/api/ai-movie/projects/${project.id}`, { method: 'DELETE' })

    if (project.id === aiMovieProjectId) {
      resetAiMovieEditorState()
    }
    loadAiMovieProjectList()
  }

  async function handleSeedAkhadaProjectClick() {
    setIsSeedingAkhadaProject(true)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/seed-akhada`, { method: 'POST' })
      const data = await response.json()
      if (response.ok) {
        await loadAiMovieProject(data.projectId)
      }
    } catch {
      // Same non-fatal pattern as the rest of this list — the button stays
      // clickable to try again rather than a whole error banner.
    }
    setIsSeedingAkhadaProject(false)
  }

  // Creates (once) the "[TEST] Idea of an Idea" project for trying the
  // Production Dossier, then opens its dossier.
  async function handleSeedDossierTestProjectClick() {
    setIsSeedingDossierTestProject(true)
    try {
      const response = await fetch(`${BACKEND_URL}/api/production/dev/seed-test-project`, { method: 'POST' })
      const data = await response.json()
      if (response.ok) {
        await loadAiMovieProject(data.projectId)
        setAiMovieView('dossier')
      }
    } catch {
      // Same non-fatal pattern as the Akhada button: just stays clickable.
    }
    setIsSeedingDossierTestProject(false)
  }

  function handleAiMovieDossierViewClick() {
    setAiMovieView((prev) => (prev === 'dossier' ? 'editor' : 'dossier'))
  }

  function handleAiMovieAllProjectsClick() {
    setAiMovieView('allProjects')
    loadAiMovieProjectList()
  }

  function handleAiMovieReferenceViewClick() {
    // Toggle: click again to go straight back to the project you were on,
    // instead of dead-ending into a screen only reachable back out through
    // All Projects.
    setAiMovieView((prev) => (prev === 'reference' ? 'editor' : 'reference'))
  }

  // Picking "AI Movie" off the Movie/AI Movie picker used to always land on
  // a blank editor or the All Projects list, even if you'd been mid-way
  // through a real project last time -- resume it directly instead, same
  // as the Movie side already does for its own last-loaded project.
  function handleChooseAiMovieMode() {
    setAppMode('ai')
    const savedProjectId = localStorage.getItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY)
    if (savedProjectId) {
      loadAiMovieProject(savedProjectId)
    }
  }

  // The free repair for beats abandoned mid-write (a server restart). Opening a project no longer does this by itself, so the page asks
  // for it when the project report says some beat is stuck. No AI is used. Returns the project again (or the one it was given).
  async function repairAiMovieStuckBeats(projectId, data) {
    if (!(data?.maintenance?.stuckBeats > 0)) return data
    try {
      const repaired = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}/repair-stuck-beats`, { method: 'POST' })
      if (!repaired.ok) return data
      const again = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}`)
      return again.ok ? await again.json() : data
    } catch { return data }
  }

  async function loadAiMovieProject(id) {
    setAiMovieAnalyzeError(null)
    setAiMovieFocusedStage(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${id}`)
      let data = await response.json()
      if (response.ok) data = await repairAiMovieStuckBeats(id, data)

      if (!response.ok) {
        setAiMovieAnalyzeError(data.error || t.genericError)
        // A saved project id that no longer resolves (deleted, or from
        // another environment's data) shouldn't keep silently failing to
        // resume on every future visit -- forget it and fall back to the
        // normal blank editor.
        localStorage.removeItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY)
        return
      }

      setAiMovieAnalyzeInput(data.pastedText)
      setAiMovieMaintenance(data.maintenance ?? null)
      setAiMovieAnalyzeStage(data.detectedStage)
      setAiMovieBackfillResult(data.backfill && Object.keys(data.backfill).length > 0 ? data.backfill : null)
      setAiMovieAssets(data.assets)
      setAiMovieProjectId(data.id)
      localStorage.setItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY, String(data.id))
      setAiMovieProjectTitle(data.title)
      setAiMovieScreenplayOnly(Boolean(data.screenplayOnly))
      setAiMovieBackfillError(null)
      setAiMovieBackfillNote(null)
      setAiMovieStageStatus(data.stageStatus ?? {}); setAiMovieStageApprovals(data.stageApprovals ?? {})
      setShowAiMovieStageFeedbackForm(false)
      setAiMovieStageFeedbackText('')
      setAiMovieStageError(null)
      setAiMovieExpandedStages({})
      setShowAiMovieScreenplayBeatFeedbackForm(false)
      setAiMovieScreenplayBeatFeedbackText('')
      setAiMovieView('editor')
      loadAiMovieReferenceFiles(data.id)

      // Reopening a project mid-screenplay-generation (e.g. after a page
      // reload) resumes polling on its own rather than leaving a stale
      // "generating" beat on screen until the user happens to click
      // something.
      if (data.backfill?.scriptCheck?.status === 'running') pollAiMovieScriptCheck(data.id)
      const screenplayBeats = data.backfill?.screenplayBeats ?? []
      const currentBeat = screenplayBeats.find((b) => b.status !== 'approved')
      const firstUnfinishedIndex = screenplayBeats.findIndex((b) => b.status !== 'approved')
      setAiMovieScreenplayViewIndex(firstUnfinishedIndex === -1 ? 0 : firstUnfinishedIndex)
      if (currentBeat && (currentBeat.status === 'generating' || currentBeat.status === 'not_started')) {
        pollAiMovieScreenplayUntilReady(data.id)
      }
    } catch {
      setAiMovieAnalyzeError(t.genericError)
    }
  }

  async function loadAiMovieReferenceFiles(projectId) {
    if (!projectId) {
      setAiMovieReferenceFileList([])
      return
    }
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/reference-files?projectId=${projectId}`)
      if (response.ok) setAiMovieReferenceFileList(await response.json())
    } catch {
      // Same as the project list — staying stale here isn't worth an error banner.
    }
  }

  async function handleAddAiMovieReferenceTextClick() {
    if (!aiMovieReferenceText.trim()) return

    setIsAddingAiMovieReferenceText(true)
    setAiMovieReferenceError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/reference-files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: aiMovieProjectId,
          label: aiMovieReferenceText.slice(0, 40),
          content: aiMovieReferenceText,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieReferenceError(data.error || t.genericError)
      } else {
        if (!aiMovieProjectId) {
          setAiMovieProjectId(data.projectId)
          localStorage.setItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY, String(data.projectId))
        }
        setAiMovieReferenceText('')
        await loadAiMovieReferenceFiles(data.projectId)
      }
    } catch {
      setAiMovieReferenceError(t.genericError)
    }
    setIsAddingAiMovieReferenceText(false)
  }

  async function handleAiMovieReferenceFileSelected(event) {
    const files = Array.from(event.target.files)
    event.target.value = ''
    if (files.length === 0) return

    setIsUploadingAiMovieReferenceFile(true)
    setAiMovieReferenceError(null)
    try {
      const formData = new FormData()
      files.forEach((file) => formData.append('files', file))
      if (aiMovieProjectId) formData.append('projectId', aiMovieProjectId)

      const response = await fetch(`${BACKEND_URL}/api/ai-movie/reference-files/upload`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieReferenceError(data.error || t.genericError)
      } else {
        if (!aiMovieProjectId) {
          setAiMovieProjectId(data.projectId)
          localStorage.setItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY, String(data.projectId))
        }
        if (data.errors?.length > 0) {
          setAiMovieReferenceError(data.errors.map((e) => `${e.filename}: ${e.error}`).join(' · '))
        }
        await loadAiMovieReferenceFiles(data.projectId)
      }
    } catch {
      setAiMovieReferenceError(t.genericError)
    }
    setIsUploadingAiMovieReferenceFile(false)
  }

  async function handleDeleteAiMovieReferenceFileClick(id) {
    try {
      await fetch(`${BACKEND_URL}/api/ai-movie/reference-files/${id}`, { method: 'DELETE' })
      setAiMovieReferenceFileList((list) => list.filter((f) => f.id !== id))
    } catch {
      setAiMovieReferenceError(t.genericError)
    }
  }

  async function handleGenerateAiMovieFromReferenceClick() {
    if (!aiMovieProjectId) return

    setIsGeneratingAiMovieFromReference(true)
    setAiMovieReferenceError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/generate-from-reference`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: aiMovieProjectId }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieReferenceError(data.error || t.genericError)
      } else {
        setAiMovieAnalyzeInput(data.pastedText)
        setAiMovieAnalyzeStage(data.stage)
        setAiMovieAnalyzeError(null)
        setAiMovieBackfillResult(data.backfill)
        setAiMovieBackfillError(null)
        setAiMovieBackfillNote(null)
        setAiMovieAssets(data.assets)
        setAiMovieStageStatus(data.stageStatus ?? {}); setAiMovieStageApprovals(data.stageApprovals ?? {})
        if (data.backfill?.story?.title) setAiMovieProjectTitle(data.backfill.story.title.en)
      }
    } catch {
      setAiMovieReferenceError(t.genericError)
    }
    setIsGeneratingAiMovieFromReference(false)
  }

  // Kicks the fill off, then polls status instead of waiting on one
  // long-lived request — the backend does 5 sequential Gemini calls for
  // this (synopsis, characters, three-act, and 46 beats in two batches),
  // which reliably took long enough to hit a network-level timeout when
  // held open in a single response.
  async function handleFillAkhadaStagesClick() {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsFillingAkhadaStages(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}/fill-akhada-stages`, {
        method: 'POST',
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
        setIsFillingAkhadaStages(false)
        return
      }
    } catch {
      setAiMovieStageError(t.genericError)
      setIsFillingAkhadaStages(false)
      return
    }

    const pollFillStatus = async () => {
      try {
        const statusResponse = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}/fill-akhada-status`)
        const statusData = await statusResponse.json()
        if (statusData.status === 'done') {
          await loadAiMovieProject(projectId)
          setIsFillingAkhadaStages(false)
          return
        }
        if (statusData.status === 'error') {
          setAiMovieStageError(statusData.error || t.genericError)
          setIsFillingAkhadaStages(false)
          return
        }
        setTimeout(pollFillStatus, 4000)
      } catch {
        setAiMovieStageError(t.genericError)
        setIsFillingAkhadaStages(false)
      }
    }
    setTimeout(pollFillStatus, 4000)
  }

  // Purely numeric and instant (no Gemini call) -- a plain synchronous
  // request/response, unlike the multi-Gemini-call fill above.
  async function handleFillAkhadaBeatDurationsClick() {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsFillingAkhadaBeatDurations(true)
    setAiMovieStageError(null)
    setAiMovieFillBeatDurationsNote(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}/fill-akhada-beat-durations`, {
        method: 'POST',
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        await loadAiMovieProject(projectId)
        setAiMovieFillBeatDurationsNote(t.aiMovieFillBeatDurationsResultNote(data.updated, data.total))
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsFillingAkhadaBeatDurations(false)
  }

  // Screenplay writes one beat at a time in the background (a 46-beat sheet
  // has to expand into ~120-150 scenes -- far too much for one request to
  // hold open), so its generate call is polled instead of awaited directly.
  // Every other stage is small enough to stay a single synchronous call.
  async function runGenerateAiMovieStage(stageKey, feedback) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsGeneratingAiMovieStage(true)
    setAiMovieStageError(null)
    setAiMovieScreenplayProgress(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/${stageKey}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(feedback ? { projectId, feedback } : { projectId }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
        setIsGeneratingAiMovieStage(false)
        return
      }

      if (stageKey !== 'screenplay') {
        setAiMovieBackfillResult((prev) => ({ ...(prev ?? {}), [stageKey]: data.content }))
        setAiMovieStageStatus((prev) => ({ ...prev, [stageKey]: { status: 'pending', feedback: feedback ?? null, judge: data.judge ?? null } }))
        setShowAiMovieStageFeedbackForm(false)
        setAiMovieStageFeedbackText('')
        setIsGeneratingAiMovieStage(false)
        return
      }
    } catch {
      setAiMovieStageError(t.genericError)
      setIsGeneratingAiMovieStage(false)
      return
    }

    const pollScreenplayStatus = async () => {
      try {
        const statusResponse = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/status?projectId=${projectId}`)
        const statusData = await statusResponse.json()
        if (statusData.status === 'done') {
          await loadAiMovieProject(projectId)
          setShowAiMovieStageFeedbackForm(false)
          setAiMovieStageFeedbackText('')
          setAiMovieScreenplayProgress(null)
          setIsGeneratingAiMovieStage(false)
          return
        }
        if (statusData.status === 'error') {
          setAiMovieStageError(statusData.error || t.genericError)
          setAiMovieScreenplayProgress(null)
          setIsGeneratingAiMovieStage(false)
          return
        }
        setAiMovieScreenplayProgress({ completed: statusData.completed ?? 0, total: statusData.total ?? 0 })
        setTimeout(pollScreenplayStatus, 4000)
      } catch {
        setAiMovieStageError(t.genericError)
        setAiMovieScreenplayProgress(null)
        setIsGeneratingAiMovieStage(false)
      }
    }
    setTimeout(pollScreenplayStatus, 4000)
  }

  function handleGenerateAiMovieStageClick(stageKey) {
    runGenerateAiMovieStage(stageKey, null)
  }

  function handleSubmitAiMovieStageFeedbackClick(stageKey) {
    if (!aiMovieStageFeedbackText.trim()) return
    runGenerateAiMovieStage(stageKey, aiMovieStageFeedbackText)
  }

  async function handleApproveAiMovieStageClick(stageKey) {
    if (!aiMovieProjectId) return

    setIsApprovingAiMovieStage(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/${stageKey}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: aiMovieProjectId }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieStageStatus((prev) => ({ ...prev, [stageKey]: { status: 'approved', feedback: null } }))
        setAiMovieStageApprovals((prev) => ({ ...prev, [stageKey]: { state: 'recorded', label: 'Approved just now' } }))
        if (data.assets) setAiMovieAssets(data.assets)
        // Move on to the next stage, the way the long column used to.
        setAiMovieFocusedStage(null)
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsApprovingAiMovieStage(false)
  }

  // Screenplay is generated and reviewed one beat at a time (a running
  // buffer of a few beats stays ready ahead of whichever one the user is
  // currently looking at), so its progress lives entirely in
  // backfill.screenplayBeats rather than one flat stage. Polling just
  // re-fetches the normal project detail until the beat the user needs to
  // see next is actually ready.
  async function pollAiMovieScreenplayUntilReady(projectId, idlePolls = 0) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}`)
      let data = await response.json()
      if (!response.ok) return
      data = await repairAiMovieStuckBeats(projectId, data)
      setAiMovieMaintenance(data.maintenance ?? null)

      setAiMovieBackfillResult((prev) => ({ ...(prev ?? {}), screenplayBeats: data.backfill?.screenplayBeats ?? [] }))
      setAiMovieStageStatus(data.stageStatus ?? {}); setAiMovieStageApprovals(data.stageApprovals ?? {})

      const beats = data.backfill?.screenplayBeats ?? []
      const currentIndex = beats.findIndex((b) => b.status !== 'approved')
      const stillWaiting = currentIndex !== -1 && (beats[currentIndex].status === 'generating' || beats[currentIndex].status === 'not_started')
      // Reading the project no longer restarts writing by itself, so stop waiting once nothing is actually being written for a few checks.
      const writingNow = beats.some((b) => b.status === 'generating')
      const idle = writingNow ? 0 : idlePolls + 1
      if (stillWaiting && idle < 4) {
        setTimeout(() => pollAiMovieScreenplayUntilReady(projectId, idle), 4000)
      }
    } catch {
      // A missed poll just tries again on the next click/approve — not
      // worth surfacing as an error banner on its own.
    }
  }

  // The beats on the screen follow the "Write the whole screenplay" job: fetch the project again and show whatever has been written so far
  // Drag a scene in the list to a new place in its beat: done as the same safe "move up / move down" steps the buttons use, one after the other (each can be undone)
  const aiMovieDragFrom = useRef(null)
  async function moveAiMovieSceneTo(beatIndex, from, to) {
    if (from === to || !Number.isInteger(from) || !Number.isInteger(to)) return
    const direction = to > from ? 'down' : 'up'
    for (let step = 0; step < Math.abs(to - from); step++) {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/scenes/${from + (direction === 'down' ? step : -step)}/move`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: aiMovieProjectId, direction }) })
      if (!response.ok) break
    }
    await refreshAiMovieScreenplayNow(aiMovieProjectId)
    setAiMovieSelectedSceneIndex(to)
  }

  async function refreshAiMovieScreenplayNow(projectId) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}`)
      const data = await response.json()
      if (!response.ok) return
      setAiMovieMaintenance(data.maintenance ?? null)
      setAiMovieBackfillResult((prev) => ({ ...(prev ?? {}), screenplayBeats: data.backfill?.screenplayBeats ?? [], removedScenes: data.backfill?.removedScenes ?? [] }))
      setAiMovieStageStatus(data.stageStatus ?? {}); setAiMovieStageApprovals(data.stageApprovals ?? {})
    } catch {
      // the next refresh tries again
    }
  }

  async function handleGenerateAiMovieScreenplayClick() {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setAiMovieScreenplayViewIndex(0)
    setIsGeneratingAiMovieScreenplayBeat(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
        setIsGeneratingAiMovieScreenplayBeat(false)
        return
      }
    } catch {
      setAiMovieStageError(t.genericError)
      setIsGeneratingAiMovieScreenplayBeat(false)
      return
    }
    await pollAiMovieScreenplayUntilReady(projectId)
    setIsGeneratingAiMovieScreenplayBeat(false)
  }

  async function handleApproveAiMovieScreenplayBeatClick(beatIndex) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsApprovingAiMovieScreenplayBeat(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
        setIsApprovingAiMovieScreenplayBeat(false)
        return
      }
      setShowAiMovieScreenplayBeatFeedbackForm(false)
      setAiMovieScreenplayBeatFeedbackText('')
      // the approval worked; if Production could not be prepared right after it, say so (it can be retried from the Production page)
      if (data.productionPlanning && !['prepared', 'already_prepared', 'repaired_partial'].includes(data.productionPlanning.status)) setAiMovieStageError(`Screenplay approved. ${data.productionPlanning.message || 'Production was not prepared.'}`)
      // Slide forward to the next beat -- still just a default position;
      // Prev/Next stay free to move anywhere from here.
      setAiMovieBeatTurnDirection('next')
      setAiMovieScreenplayViewIndex((i) => i + 1)
    } catch {
      setAiMovieStageError(t.genericError)
      setIsApprovingAiMovieScreenplayBeat(false)
      return
    }
    await pollAiMovieScreenplayUntilReady(projectId)
    setIsApprovingAiMovieScreenplayBeat(false)
  }

  async function handleRunAiMovieScriptDoctorClick(beatIndex) {
    if (!aiMovieProjectId) return
    setIsRunningAiMovieScriptDoctor(true)
    setAiMovieDoctorBeatFixText(null)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/doctor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: aiMovieProjectId }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          beats[beatIndex] = { ...(beats[beatIndex] ?? {}), doctorNotes: data.doctorNotes }
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsRunningAiMovieScriptDoctor(false)
  }

  async function handleWriteAiMovieSongSheetClick(beatIndex) {
    if (!aiMovieProjectId) return
    setIsWritingAiMovieSongSheet(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/song`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: aiMovieProjectId }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          beats[beatIndex] = { ...(beats[beatIndex] ?? {}), song: data.song }
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsWritingAiMovieSongSheet(false)
  }

  // Places the INTERVAL after the given beat, or removes it (null).
  async function handleSetAiMovieIntervalClick(afterBeat) {
    if (!aiMovieProjectId) return
    setIsSavingAiMovieInterval(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${aiMovieProjectId}/interval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ afterBeat }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => ({ ...(prev ?? {}), intervalAfterBeat: data.intervalAfterBeat }))
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsSavingAiMovieInterval(false)
  }

  // Grows a written-but-short beat to its fixed Beat Sheet time, keeping
  // every existing scene and dialogue line -- the target itself never
  // changes; only more screenplay is added. Shares the regenerate button's
  // busy flag, since both are whole-beat AI operations.
  async function handleExtendAiMovieScreenplayBeatClick(beatIndex) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsGeneratingAiMovieScreenplayBeat(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/extend-to-target`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          beats[beatIndex] = { ...(beats[beatIndex] ?? {}), scenes: data.scenes, status: 'pending' }
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsGeneratingAiMovieScreenplayBeat(false)
  }

  // Also used as a plain retry (no feedback text) when a beat's status
  // came back "error".
  async function handleRegenerateAiMovieScreenplayBeatClick(beatIndex, feedback) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsGeneratingAiMovieScreenplayBeat(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, feedback: feedback || undefined }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          beats[beatIndex] = { ...(beats[beatIndex] ?? {}), scenes: data.scenes, status: 'pending', feedback: feedback || null, doctorNotes: null }
          // The beat's own runtimeMinutes target (in `plot`) stays exactly
          // as the Beat Sheet set it -- it's the film's fixed pacing, never
          // adjusted to match whatever a regeneration happened to produce.
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
        setShowAiMovieScreenplayBeatFeedbackForm(false)
        setAiMovieScreenplayBeatFeedbackText('')
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsGeneratingAiMovieScreenplayBeat(false)
  }

  // Lets the user pick any one scene (approved beat or not) and ask for any
  // kind of change -- longer, shorter, different tone/content, a fixed
  // detail, or anything else -- scoped to that one scene only, leaving its
  // siblings in the same beat untouched. The beat's own runtimeMinutes
  // target stays fixed (it's the Beat Sheet's designed pacing) -- a longer
  // revised scene simply shows the beat as over target.
  async function handleReviseAiMovieScreenplaySceneClick(beatIndex, sceneIndex, instruction, doctorNoteIndex) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsRevisingAiMovieScreenplayScene(true)
    setAiMovieStageError(null)
    try {
      const response = await fetch(
        `${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/scenes/${sceneIndex}/revise`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projectId, instruction: instruction || undefined, doctorNoteIndex }),
        }
      )
      const data = await response.json()
      if (!response.ok) {
        setAiMovieStageError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          const existing = beats[beatIndex] ?? {}
          beats[beatIndex] = { ...existing, scenes: data.scenes, status: 'pending', doctorNotes: data.doctorNotes ?? existing.doctorNotes }
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
        setAiMovieRevisingSceneIndex(null)
        setAiMovieReviseSceneText('')
      }
    } catch {
      setAiMovieStageError(t.genericError)
    }
    setIsRevisingAiMovieScreenplayScene(false)
  }

  // Only available once the beat is approved -- dialogue is a refinement
  // made on an already-finalized scene, right in place, never a separate
  // pass done after the whole screenplay. Doesn't touch the scene's own
  // heading/action, so unlike a revision this never puts the beat back to
  // "pending."
  function applyAiMovieSceneDialogue(beatIndex, sceneIndex, data) {
    setAiMovieBackfillResult((prev) => {
      const beats = [...(prev?.screenplayBeats ?? [])]
      const existing = beats[beatIndex]
      if (!existing) return prev ?? {}
      const scenes = existing.scenes.map((s, i) => (i === sceneIndex
          ? {
              ...s,
              content: data.content,
              characters: data.characters,
              ...(typeof data.estimatedMinutes === 'number' ? { estimatedMinutes: data.estimatedMinutes } : {}),
            }
          : s))
      beats[beatIndex] = { ...existing, scenes }
      return { ...(prev ?? {}), screenplayBeats: beats }
    })
  }

  async function postAiMovieSceneDialogue(projectId, beatIndex, sceneIndex, body) {
    const response = await fetch(
      `${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/scenes/${sceneIndex}/dialogue`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...body }),
      }
    )
    const data = await response.json()
    return { ok: response.ok, data }
  }

  async function handleWriteAiMovieDialogueClick(beatIndex, sceneIndex, instruction) {
    if (!aiMovieProjectId) return
    const projectId = aiMovieProjectId

    setIsWritingAiMovieDialogue(true)
    setAiMovieDialogueError(null)
    try {
      const { ok, data } = await postAiMovieSceneDialogue(projectId, beatIndex, sceneIndex, { instruction: instruction || undefined })
      if (!ok) {
        setAiMovieDialogueError({ key: `${beatIndex}-${sceneIndex}`, message: data.error || t.genericError })
      } else {
        applyAiMovieSceneDialogue(beatIndex, sceneIndex, data)
        setAiMovieDialogueSceneIndex(null)
        setAiMovieDialogueInstructionText('')
      }
    } catch {
      setAiMovieDialogueError({ key: `${beatIndex}-${sceneIndex}`, message: t.genericError })
    }
    setIsWritingAiMovieDialogue(false)
  }

  // One narrator voice-over across the whole beat (user request): the
  // scenes go through Write Dialogue one at a time, in order, with the
  // same brief, so each scene continues the narration saved in the one
  // before it. Stops at the first scene that fails, keeping what's done.
  async function handleWriteAiMovieBeatNarrationClick(beatIndex, brief) {
    if (!aiMovieProjectId || !brief.trim()) return
    const projectId = aiMovieProjectId
    const sceneCount = aiMovieBackfillResult?.screenplayBeats?.[beatIndex]?.scenes?.length ?? 0

    setIsWritingAiMovieDialogue(true)
    setAiMovieNarrationError(null)
    let failed = false
    for (let sceneIndex = 0; sceneIndex < sceneCount; sceneIndex++) {
      setAiMovieNarrationProgress({ scene: sceneIndex + 1, total: sceneCount })
      try {
        const { ok, data } = await postAiMovieSceneDialogue(projectId, beatIndex, sceneIndex, { narrationBrief: brief })
        if (!ok) {
          setAiMovieNarrationError(t.aiMovieBeatNarrationSceneError(sceneIndex + 1, data.error || t.genericError))
          failed = true
          break
        }
        applyAiMovieSceneDialogue(beatIndex, sceneIndex, data)
      } catch {
        setAiMovieNarrationError(t.aiMovieBeatNarrationSceneError(sceneIndex + 1, t.genericError))
        failed = true
        break
      }
    }
    setAiMovieNarrationProgress(null)
    setIsWritingAiMovieDialogue(false)
    if (!failed) {
      setAiMovieNarrationBeatIndex(null)
      setAiMovieNarrationText('')
    }
  }

  // Fallback duration for a beat or scene written before runtimeMinutes/
  // estimatedMinutes existed on its own -- older projects (and beats/
  // scenes generated before that field shipped) have no stored duration at
  // all, so without this they'd simply show nothing. A rough, deterministic
  // word-count estimate (roughly the standard "1 page / ~1 minute" rule,
  // at an action-line-sparse ~180 words per page) beats no number, and
  // fresh generations already ask the AI directly for a real estimate via
  // the schema -- this only ever fills a genuine gap.
  function estimateAiMovieMinutesFromText(text) {
    if (!text) return 0.5
    const wordCount = text.trim().split(/\s+/).filter(Boolean).length
    const minutes = Math.round((wordCount / 180) * 2) / 2
    return Math.max(0.5, minutes)
  }

  // A beat's own real, already-written scenes are a better duration signal
  // than its description text once any exist -- falls back to estimating
  // from the beat's own description only for a beat with no scenes yet.
  function effectiveAiMovieBeatMinutes(beat, screenplayBeatEntry) {
    if (typeof beat?.runtimeMinutes === 'number') return beat.runtimeMinutes
    const scenes = screenplayBeatEntry?.scenes
    if (Array.isArray(scenes) && scenes.length > 0) {
      const total = scenes.reduce((sum, scene) => sum + effectiveAiMovieSceneMinutes(scene), 0)
      return total
    }
    return estimateAiMovieMinutesFromText(beat?.description?.en)
  }

  function effectiveAiMovieSceneMinutes(scene) {
    if (typeof scene?.estimatedMinutes === 'number') return scene.estimatedMinutes
    return estimateAiMovieMinutesFromText(scene?.action?.en)
  }

  // Collapsed by default once a stage is approved (so the page reads as a
  // compact list of "done" headers instead of a long scroll), expanded
  // while it's still the one being worked on. An explicit click always
  // overrides that default, in either direction.
  function isAiMovieStageCollapsed(stageKey, isApproved) {
    const override = aiMovieExpandedStages[stageKey]
    if (override !== undefined) return !override
    return isApproved
  }

  function toggleAiMovieStageExpanded(stageKey, currentlyCollapsed) {
    setAiMovieExpandedStages((prev) => ({ ...prev, [stageKey]: currentlyCollapsed }))
  }

  function startEditingAiMovieScene(beatIndex, sceneIndex, scene) {
    const pick = (value) => (value?.[aiMovieLanguage] || value?.en || '')
    let blocks
    if (Array.isArray(scene.content) && scene.content.length > 0) {
      blocks = scene.content.map((block) =>
        block.type === 'dialogue'
          ? { type: 'dialogue', character: block.character ?? '', parenthetical: pick(block.parenthetical), extension: block.extension ?? '', line: pick(block.line) }
          : block.type === 'transition'
            ? { type: 'transition', transition: block.transition ?? '' }
            : { type: 'action', text: pick(block.text) }
      )
    } else {
      blocks = [{ type: 'action', text: pick(scene.action) }]
      for (const line of scene.dialogue ?? []) {
        blocks.push({ type: 'dialogue', character: line.character ?? '', parenthetical: '', extension: '', line: pick(line.line) })
      }
    }
    setAiMovieEditingScene({ key: `${beatIndex}-${sceneIndex}`, heading: scene.sceneHeading?.en ?? '', blocks })
    setAiMovieSceneEditError(null)
    setAiMovieSceneEditFixes(null)
    setAiMovieSelectedSceneIndex(sceneIndex)
  }

  function updateAiMovieEditBlock(blockIndex, patch) {
    setAiMovieEditingScene((prev) => prev && { ...prev, blocks: prev.blocks.map((b, i) => (i === blockIndex ? { ...b, ...patch } : b)) })
  }

  function insertAiMovieEditBlock(afterIndex, type) {
    const block = type === 'dialogue' ? { type: 'dialogue', character: '', parenthetical: '', extension: '', line: '' } : { type: 'action', text: '' }
    setAiMovieEditingScene((prev) => prev && { ...prev, blocks: [...prev.blocks.slice(0, afterIndex + 1), block, ...prev.blocks.slice(afterIndex + 1)] })
  }

  function removeAiMovieEditBlock(blockIndex) {
    setAiMovieEditingScene((prev) => prev && { ...prev, blocks: prev.blocks.filter((_, i) => i !== blockIndex) })
  }

  async function submitAiMovieSceneEdit(beatIndex, sceneIndex) {
    if (!aiMovieProjectId || !aiMovieEditingScene) return
    setIsSubmittingAiMovieSceneEdit(true)
    setAiMovieSceneEditError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/stages/screenplay/beats/${beatIndex}/scenes/${sceneIndex}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: aiMovieProjectId,
          language: aiMovieLanguage,
          sceneHeading: aiMovieEditingScene.heading,
          blocks: aiMovieEditingScene.blocks,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieSceneEditError(data.error || t.genericError)
      } else {
        setAiMovieBackfillResult((prev) => {
          const beats = [...(prev?.screenplayBeats ?? [])]
          const existing = beats[beatIndex]
          if (!existing) return prev ?? {}
          beats[beatIndex] = { ...existing, scenes: existing.scenes.map((s, i) => (i === sceneIndex ? data.scene : s)) }
          return { ...(prev ?? {}), screenplayBeats: beats }
        })
        setAiMovieSceneEditFixes({ key: `${beatIndex}-${sceneIndex}`, fixes: data.fixes ?? [] })
        setAiMovieEditingScene(null)
      }
    } catch {
      setAiMovieSceneEditError(t.genericError)
    }
    setIsSubmittingAiMovieSceneEdit(false)
  }

  // The scene being typed into, laid out exactly like the printed page:
  // each action / name / acting note / line is a borderless field in the
  // same font and indent, with small +/× controls in the right margin.
  function renderAiMovieEditableScene(beatIndex, sceneIndex, sceneNumber) {
    const editing = aiMovieEditingScene
    const rowsFor = (text, width) => Math.max(1, (text ?? '').split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0))
    return (
      <div key={sceneIndex} id={`script-scene-${sceneIndex}`} className="script-scene is-selected is-editing">
        <p className="script-slug">
          <span className="script-scene-number script-scene-number-left">{sceneNumber}</span>
          <input
            className="script-edit-field script-edit-slug"
            value={editing.heading}
            onChange={(e) => setAiMovieEditingScene((prev) => ({ ...prev, heading: e.target.value }))}
            aria-label={t.scriptEditHeadingLabel}
          />
          <span className="script-scene-number script-scene-number-right">{sceneNumber}</span>
        </p>
        {editing.blocks.map((block, blockIndex) => (
          <div key={blockIndex} className={`script-edit-block script-edit-block-${block.type}`}>
            {block.type === 'dialogue' ? (
              <div className="script-dialogue">
                <input
                  className="script-edit-field script-character"
                  value={block.character}
                  onChange={(e) => updateAiMovieEditBlock(blockIndex, { character: e.target.value.toUpperCase() })}
                  placeholder={t.scriptEditCharacterPlaceholder}
                />
                <input
                  className="script-edit-field script-parenthetical"
                  value={block.parenthetical}
                  onChange={(e) => updateAiMovieEditBlock(blockIndex, { parenthetical: e.target.value })}
                  placeholder={t.scriptEditParentheticalPlaceholder}
                />
                <textarea
                  className="script-edit-field script-line"
                  value={block.line}
                  rows={rowsFor(block.line, 35)}
                  onChange={(e) => updateAiMovieEditBlock(blockIndex, { line: e.target.value })}
                  placeholder={t.scriptEditLinePlaceholder}
                />
              </div>
            ) : block.type === 'transition' ? (
              <input
                className="script-edit-field script-transition"
                value={block.transition}
                onChange={(e) => updateAiMovieEditBlock(blockIndex, { transition: e.target.value.toUpperCase() })}
              />
            ) : (
              <textarea
                className="script-edit-field script-action"
                value={block.text}
                rows={rowsFor(block.text, 60)}
                onChange={(e) => updateAiMovieEditBlock(blockIndex, { text: e.target.value })}
                placeholder={t.scriptEditActionPlaceholder}
              />
            )}
            <div className="script-edit-controls">
              <button type="button" onClick={() => insertAiMovieEditBlock(blockIndex, 'action')} title={t.scriptEditAddActionButton}>+ {t.scriptEditActionShort}</button>
              <button type="button" onClick={() => insertAiMovieEditBlock(blockIndex, 'dialogue')} title={t.scriptEditAddDialogueButton}>+ {t.scriptEditDialogueShort}</button>
              <button type="button" onClick={() => removeAiMovieEditBlock(blockIndex)} title={t.scriptEditRemoveButton} aria-label={t.scriptEditRemoveButton}>×</button>
            </div>
          </div>
        ))}
        {editing.blocks.length === 0 && (
          <div className="script-edit-controls is-visible">
            <button type="button" onClick={() => insertAiMovieEditBlock(-1, 'action')}>+ {t.scriptEditActionShort}</button>
            <button type="button" onClick={() => insertAiMovieEditBlock(-1, 'dialogue')}>+ {t.scriptEditDialogueShort}</button>
          </div>
        )}
        <div className="script-edit-submit-bar">
          <p>{t.scriptEditSubmitNote}</p>
          <div>
            <button type="button" className="cancel-button" onClick={() => setAiMovieEditingScene(null)} disabled={isSubmittingAiMovieSceneEdit}>
              {t.aiMovieReviseSceneCancelButton}
            </button>
            <button type="button" className="choose-button" onClick={() => submitAiMovieSceneEdit(beatIndex, sceneIndex)} disabled={isSubmittingAiMovieSceneEdit}>
              {isSubmittingAiMovieSceneEdit ? t.scriptEditSubmittingLabel : t.scriptEditSubmitButton}
            </button>
          </div>
          {aiMovieSceneEditError && <p className="feedback-note">{aiMovieSceneEditError}</p>}
        </div>
      </div>
    )
  }

  // Full script check (the user's choice): starts it in the background,
  // then quietly refreshes its progress (and the corrected scenes) every
  // few seconds until it's done.
  const [aiMovieScriptCheckError, setAiMovieScriptCheckError] = useState(null)
  const [showAiMovieScriptCheckReport, setShowAiMovieScriptCheckReport] = useState(false)

  async function pollAiMovieScriptCheck(projectId) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${projectId}`)
      const data = await response.json()
      if (!response.ok) return
      setAiMovieBackfillResult((prev) => ({
        ...(prev ?? {}),
        screenplayBeats: data.backfill?.screenplayBeats ?? prev?.screenplayBeats ?? [],
        scriptCheck: data.backfill?.scriptCheck ?? null,
      }))
      if (data.backfill?.scriptCheck?.status === 'running') {
        setTimeout(() => pollAiMovieScriptCheck(projectId), 5000)
      }
    } catch {
      setTimeout(() => pollAiMovieScriptCheck(projectId), 10000)
    }
  }

  async function handleStartAiMovieScriptCheckClick(writtenBeatCount) {
    if (!aiMovieProjectId) return
    if (!window.confirm(t.aiMovieScriptCheckConfirm(writtenBeatCount))) return
    setAiMovieScriptCheckError(null)
    try {
      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/${aiMovieProjectId}/script-check`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) {
        setAiMovieScriptCheckError(data.error || t.genericError)
        return
      }
      setShowAiMovieScriptCheckReport(false)
      pollAiMovieScriptCheck(aiMovieProjectId)
    } catch {
      setAiMovieScriptCheckError(t.genericError)
    }
  }

  function shownAiMovieStage() {
    return aiMovieFocusedStage ?? getAiMovieCurrentStage(aiMovieStageStatus)?.key ?? 'screenplay'
  }

  function handleAiMovieStageClick(stageKey) {
    setIsSidebarOpen(false)
    setAiMovieView('editor')
    setAiMovieFocusedStage(stageKey)
    // A stage opened from the menu is shown open, even if it's approved.
    setAiMovieExpandedStages((prev) => ({ ...prev, [stageKey]: true }))
    window.scrollTo({ top: 0, behavior: 'smooth' })
    document.querySelector('.chat-viewport')?.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  function handleAiMovieExportClick() {
    if (!aiMovieProjectId) return

    setIsExportingAiMovieProject(true)
    try {
      const project = {
        title: aiMovieProjectTitle,
        pastedText: aiMovieAnalyzeInput,
        detectedStage: aiMovieAnalyzeStage,
        backfill: aiMovieBackfillResult,
        assets: aiMovieAssets,
        stageStatus: aiMovieStageStatus,
      }
      const payload = { exportedFrom: 'filmmaking-app-ai-movie', version: 2, project }

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const nameBase = (aiMovieProjectTitle || aiMovieAnalyzeInput || 'ai-movie-project').slice(0, 40).replace(/[^\w\- ]/g, '').trim() || 'ai-movie-project'
      link.href = url
      link.download = `${nameBase}-${formatExportTimestamp()}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      setAiMovieAnalyzeError(t.genericError)
    }
    setIsExportingAiMovieProject(false)
  }

  async function handleAiMovieImportFileSelected(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return

    setAiMovieAnalyzeError(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)

      const response = await fetch(`${BACKEND_URL}/api/ai-movie/projects/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: parsed.project }),
      })
      const data = await response.json()

      if (!response.ok) {
        setAiMovieAnalyzeError(data.error || t.genericError)
        return
      }

      await loadAiMovieProject(data.id)
    } catch {
      setAiMovieAnalyzeError(t.importInvalidFile)
    }
  }

  async function loadUsers() {
    const response = await fetch(`${BACKEND_URL}/api/auth/users`)
    if (response.ok) setUsers(await response.json())
  }

  async function toggleWorkDetails(userId) {
    if (workDetails?.userId === userId) { setWorkDetails(null); return }
    try {
      const response = await fetch(`${BACKEND_URL}/api/admin/writer-activity?userId=${userId}`)
      if (response.ok) setWorkDetails({ userId, ...(await response.json()) })
    } catch { /* the panel just stays closed */ }
  }

  async function handleToggleManageUsers() {
    if (!showManageUsers) await loadUsers()
    setShowManageUsers(!showManageUsers)
  }

  async function handleCreateUserSubmit(e) {
    e.preventDefault()
    // Say exactly what's missing rather than silently greying the button
    // out (browser autofill can show text the app never received).
    const missing = [
      !newUserName.trim() && t.crewNameLabel,
      !newUserUsername.trim() && t.usernameLabel,
      !newUserPassword && t.passwordLabel,
    ].filter(Boolean)
    if (missing.length > 0) {
      setUserManagementError(t.newUserMissingFields(missing.join(', ')))
      return
    }
    if (newUserRole !== 'admin' && newUserRole !== 'production' && newUserRole !== 'designer' && newUserRole !== 'independent_writer' && !newUserConceptId) {
      setUserManagementError(t.newUserNeedsProject)
      return
    }
    setIsCreatingUser(true)
    setUserManagementError(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newUserName,
          username: newUserUsername,
          password: newUserPassword,
          role: newUserRole,
          conceptId: newUserRole === 'admin' ? null : newUserConceptId,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setUserManagementError(data.error || t.genericError)
        setIsCreatingUser(false)
        return
      }

      setUsers((prev) => [...prev, data])
      setNewUserName('')
      setNewUserUsername('')
      setNewUserPassword('')
      setNewUserConceptId('')
    } catch {
      setUserManagementError(t.genericError)
    }

    setIsCreatingUser(false)
  }

  async function handleDeleteUserClick(id) {
    await fetch(`${BACKEND_URL}/api/auth/users/${id}`, { method: 'DELETE' })
    setUsers((prev) => prev.filter((u) => u.id !== id))
  }

  // Everything that loads real project data waits until we know who's
  // logged in — these fetches would 401 otherwise.
  useEffect(() => {
    if (!currentUser || currentUser.role === 'designer') return

    loadProjectList()

    // A scoped team account only ever has the one project it was assigned
    // to — load it directly rather than relying on localStorage, which
    // won't be set yet on a device they haven't used before.
    if (currentUser.role !== 'admin' && currentUser.conceptId) {
      loadProject(currentUser.conceptId)
    } else {
      const savedConceptId = localStorage.getItem(CURRENT_CONCEPT_STORAGE_KEY)
      if (savedConceptId && currentUser.role === 'admin') {
        loadProject(savedConceptId)
      } else if (savedConceptId) {
        // The remembered project may belong to ANOTHER login that used this same phone / browser (the admin's, for example). A login that works on its own
        // projects only reopens it when it is really on its own list — otherwise the screen would open a project it may not touch ("no access").
        fetch(`${BACKEND_URL}/api/concepts`)
          .then((res) => (res.ok ? res.json() : []))
          .then((list) => {
            if (Array.isArray(list) && list.some((project) => String(project.id) === String(savedConceptId))) loadProject(savedConceptId)
            else localStorage.removeItem(CURRENT_CONCEPT_STORAGE_KEY)
          })
          .catch(() => {})
      }
    }

    if (currentUser.role !== 'director' && currentUser.role !== 'production' && !isWriterRole(currentUser.role)) {
      fetch(`${BACKEND_URL}/api/google/status`)
        .then((res) => res.json())
        .then((data) => setGoogleConnected(data.connected))
        .catch(() => {})
    }

    const params = new URLSearchParams(window.location.search)
    // Back from Google's login page after "Connect with Google" in the
    // Production Dossier: remember the result, then reopen that dossier.
    if (params.has('googleDriveConnected') || params.has('googleDriveError')) {
      try {
        sessionStorage.setItem('filmybase:driveReturn', params.has('googleDriveConnected') ? 'connected' : `error:${params.get('reason') || 'unknown'}`)
      } catch { /* private mode: the dossier simply will not show a message */ }
      window.history.replaceState({}, '', window.location.pathname)
      setAppMode('ai')
      const returnProjectId = localStorage.getItem(CURRENT_AI_MOVIE_PROJECT_STORAGE_KEY)
      if (returnProjectId) loadAiMovieProject(returnProjectId).then(() => setAiMovieView('dossier'))
    }
    if (params.has('googleContactsConnected')) {
      setGoogleConnected(true)
      setGoogleContactsNotice('connected')
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.has('googleContactsError')) {
      setGoogleContactsNotice('error')
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [currentUser])

  async function loadGoogleContacts() {
    if (googleContacts) return googleContacts

    setIsLoadingGoogleContacts(true)
    try {
      const response = await fetch(`${BACKEND_URL}/api/google/contacts`)
      const data = await response.json()
      if (!response.ok) {
        setIsLoadingGoogleContacts(false)
        return []
      }
      setGoogleContacts(data)
      setIsLoadingGoogleContacts(false)
      return data
    } catch {
      setIsLoadingGoogleContacts(false)
      return []
    }
  }

  async function handleAddCrewMemberFromContact(category, { characterName, name, contactNumber, photoUrl }) {
    setIsAddingCrew(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/crew/from-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneListId: sceneList.id, category, characterName, name, contactNumber, photoUrl }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsAddingCrew(false)
        return
      }

      setCrewMembers((prev) => [...prev, data])
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsAddingCrew(false)
  }

  function handleNewIdeaClick(forAgent = activeAgent) {
    setHomeChoice(null)
    localStorage.removeItem(CURRENT_CONCEPT_STORAGE_KEY)
    setConcept('')
    setConceptId(null)
    setProjectTitle(null)
    setStorylines(null)
    setPendingStoryline(null)
    setRegenerateFeedback('')
    setReviseFeedback('')
    setErrorMessage(null)
    setPitchDeck(null)
    setShowFeedbackForm(false)
    setFeedbackText('')
    setCharacterSheet(null)
    setShowCharacterSheetFeedbackForm(false)
    setCharacterSheetFeedbackText('')
    setThreeActStructure(null)
    setStructureHistory([])
    setShowStructureFeedbackForm(false)
    setStructureFeedbackText('')
    setExpandedVersionId(null)
    setExpandedVersionContent(null)
    setBitSheet(null)
    setShowBitSheetFeedbackForm(false)
    setBitSheetFeedbackText('')
    setSceneList(null)
    setShowSceneListFeedbackForm(false)
    setSceneListFeedbackText('')
    setScreenplayScenesByKey({})
    setScreenplayFeedbackFormKey(null)
    setScreenplayFeedbackTextByKey({})
    setScriptBreakdown(null)
    setShowBreakdownFeedbackForm(false)
    setBreakdownFeedbackText('')
    setEditingBreakdownCategory(null)
    setBreakdownCategoryDraft([])
    setShootSchedule(null)
    setShowScheduleFeedbackForm(false)
    setScheduleFeedbackText('')
    setCharacterAvailability({})
    setLocationAvailability({})
    setScheduleStartDate(defaultTentativeStartDate())
    setScheduleTargetDays(10)
    setProjectType(forAgent)
    setImportScreenplayText('')
    setStartStage('idea')
    setClearDraftHistorySignal((n) => n + 1)
  }

  function handleGoHomeClick() {
    if (isScopedToOneProject) return
    setActiveAgent('story')
    handleNewIdeaClick('story')
    setIsSidebarOpen(false)
  }

  async function handleRenameProjectClick() {
    if (!conceptId) return
    const currentLabel = projectTitle || (pitchDeck ? pitchDeck.title[language] : concept)
    const nextTitle = window.prompt(t.renameProjectPrompt, currentLabel)
    if (nextTitle === null) return

    const trimmed = nextTitle.trim()
    const response = await fetch(`${BACKEND_URL}/api/concepts/${conceptId}/title`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: trimmed || null }),
    })
    if (!response.ok) return

    const data = await response.json()
    setProjectTitle(data.title)
    loadProjectList()
  }

  async function handlePinToggleClick(item) {
    await fetch(`${BACKEND_URL}/api/concepts/${item.id}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: !item.pinned }),
    })
    loadProjectList()
  }

  async function handleDeleteProjectClick(item) {
    if (!window.confirm(t.deleteProjectConfirm)) return

    await fetch(`${BACKEND_URL}/api/concepts/${item.id}`, { method: 'DELETE' })

    if (item.id === conceptId) {
      handleNewIdeaClick()
    }
    loadProjectList()
  }

  async function urlToDataUrl(url) {
    const response = await fetch(url)
    const blob = await response.blob()
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  }

  async function handleExportClick() {
    if (!conceptId) return

    setIsExportingProject(true)
    setErrorMessage(null)

    try {
      const crewMembersWithPhotos = await Promise.all(
        crewMembers.map(async (member) => ({
          ...member,
          photoDataUrl: member.photoUrl ? await urlToDataUrl(member.photoUrl).catch(() => null) : null,
        }))
      )

      const project = {
        projectType,
        concept,
        title: projectTitle,
        storylines,
        pitchDeck,
        characterSheet,
        threeActStructure,
        bitSheet,
        sceneList,
        screenplayScenes: Object.values(screenplayScenesByKey),
        scriptBreakdown,
        shootSchedule,
        crewMembers: crewMembersWithPhotos,
      }
      // Bumped from version 1: this now round-trips the script breakdown,
      // project type, and crew/cast (including photos, inlined as base64) —
      // a v1 export missed all of those on import.
      const payload = { exportedFrom: 'filmmaking-app', version: 2, project }

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const nameBase = (projectTitle || concept || 'project').slice(0, 40).replace(/[^\w\- ]/g, '').trim() || 'project'
      link.href = url
      link.download = `${nameBase}-${formatExportTimestamp()}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsExportingProject(false)
  }

  async function handleImportFileSelected(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return

    setErrorMessage(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)

      const response = await fetch(`${BACKEND_URL}/api/concepts/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: parsed.project }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        return
      }

      await loadProject(data.conceptId)
      loadProjectList()
    } catch {
      setErrorMessage(t.importInvalidFile)
    }
  }

  // the project made by "Let's go" is ready: land in it
  async function finishSkipStart(result) {
    setSkipPastedText('')
    setStartStage('idea')
    if (result?.conceptId) await loadProject(result.conceptId)
    loadProjectList()
  }

  // "Upload your draft" → proceed: an AI start from a synopsis / Bit Sheet text (same background job as "Let's go")
  async function startFromDraft(stage, text, analysis, chosenFormat) {
    setErrorMessage(null)
    const endpoint = stage === 'synopsis' ? '/api/skip-to-synopsis' : '/api/skip-to-bitsheet'
    // a draft split into episodes ("Episode 1", "Episode 2" …) is a SERIES, even when the idea screen's own switch was left on Film: sent as a film its
    // episodes would be squeezed into one story. The number of episodes is what the draft has.
    const headings = Number(analysis?.episodeHeadings) || 0
    const format = chosenFormat?.type ? { ...chosenFormat, thisEpisode: undefined } : formatType === 'film' && headings >= 2 ? { type: 'series', episodeCount: headings, episodeMinutes: Number(episodeMinutes) || 10 } : buildFormatObject()
    let response
    try {
      response = await fetch(`${BACKEND_URL}${endpoint}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: text, runtimeMinutes: format.runtimeMinutes ?? skipRuntimeMinutes, format }),
      })
    } catch { setErrorMessage(t.longRequestConnectionLost); loadProjectList(); return }
    const { data, problem } = await readServerAnswer(response)
    if (!response.ok || !data) { setErrorMessage(data?.error || problem || t.genericError); return }
    if (data.jobId) { setSkipRunning(true); setSkipJobId(data.jobId); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  }

  function useDraftAsIdea(text, format) {
    if (format?.type === 'series') { setFormatType('series'); if (format.episodeCount) setEpisodeCount(format.episodeCount); if (format.episodeMinutes) setEpisodeMinutes(format.episodeMinutes) }
    else if (format?.type === 'film') { setFormatType('film'); if (format.runtimeMinutes) setRuntimeMinutes(format.runtimeMinutes) }
    setConcept(text)
    setStartStage('idea')
    setHomeChoice('idea')
  }

  // a PDF that is already a written screenplay: the server makes the project from it, every scene as written (a background job, followed by the progress card)
  async function importPdfScreenplay({ text, title, targetScenes, format }) {
    setErrorMessage(null)
    let response
    try {
      response = await fetch(`${BACKEND_URL}/api/import-pdf-screenplay`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: text, title, targetScenes, format: format ?? { type: buildFormatObject().type } }), // without an answer from the writer only film / series is passed, never made-up minutes
      })
    } catch {
      setErrorMessage(t.longRequestConnectionLost)
      loadProjectList()
      return
    }
    const { data, problem } = await readServerAnswer(response)
    if (!response.ok || !data) { setErrorMessage(data?.error || problem || t.genericError); return }
    if (data.jobId) { setSkipRunning(true); setSkipJobId(data.jobId); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  }

  async function handleSkipAheadSubmit() {
    if (!skipPastedText.trim()) return

    setIsSkippingAhead(true)
    setErrorMessage(null)

    const endpoint =
      startStage === 'synopsis'
        ? '/api/skip-to-synopsis'
        : startStage === 'bitsheet'
          ? '/api/skip-to-bitsheet'
          : '/api/skip-to-scenelist'

    let response
    try {
      response = await fetch(`${BACKEND_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: skipPastedText, runtimeMinutes: buildFormatObject().runtimeMinutes ?? skipRuntimeMinutes, format: buildFormatObject() }),
      })
    } catch {
      // the connection broke while the server was (maybe) still working — the project may exist already
      setErrorMessage(t.longRequestConnectionLost)
      loadProjectList()
      setIsSkippingAhead(false)
      return
    }

    try {
      const { data, problem } = await readServerAnswer(response)
      if (!response.ok || !data) {
        setErrorMessage(data?.error || problem || t.genericError)
        loadProjectList()
        setIsSkippingAhead(false)
        return
      }

      // the server now makes the project in the background and answers with a job to follow (an older server answered with the project itself)
      if (data.jobId) {
        setSkipRunning(true)
        setSkipJobId(data.jobId)
        setIsSkippingAhead(false)
        return
      }
      await finishSkipStart(data)
    } catch (error) {
      setErrorMessage(`${t.genericError} (${String(error?.message ?? error).slice(0, 120)})`)
    }

    setIsSkippingAhead(false)
  }

  async function handleGenerateClick() {
    setIsLoading(true)
    setStorylines(null)
    setPitchDeck(null)
    setPendingStoryline(null)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/generate-storylines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concept, format: buildFormatObject() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsLoading(false)
        return
      }

      setConceptId(data.conceptId)
      setProjectTitle(null)
      setStorylines(data.storylines)
      localStorage.setItem(CURRENT_CONCEPT_STORAGE_KEY, String(data.conceptId))
      loadProjectList()
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsLoading(false)
  }

  async function handleRegenerateStorylinesClick() {
    setIsLoading(true)
    setErrorMessage(null)
    setStorylines(null)
    setPendingStoryline(null)

    const conceptWithFeedback = regenerateFeedback.trim()
      ? `${concept}\n\nAdditional guidance for this next attempt: ${regenerateFeedback.trim()}`
      : concept

    try {
      const response = await fetch(`${BACKEND_URL}/api/generate-storylines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ concept: conceptWithFeedback, format: buildFormatObject() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsLoading(false)
        return
      }

      setConceptId(data.conceptId)
      setProjectTitle(null)
      setStorylines(data.storylines)
      setRegenerateFeedback('')
      localStorage.setItem(CURRENT_CONCEPT_STORAGE_KEY, String(data.conceptId))
      loadProjectList()
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsLoading(false)
  }

  // Format was already chosen on the very first screen, before the idea was
  // even typed — so choosing a storyline goes straight into building the
  // pitch deck instead of asking a second, now-redundant film/series question.
  async function handleChooseClick(storyline) {
    setPendingStoryline(storyline)
    setErrorMessage(null)
    setIsGeneratingPitchDeck(true)
    setShowFeedbackForm(false)
    setFeedbackText('')
    setThreeActStructure(null)
    setStructureHistory([])
    setExpandedVersionId(null)
    setExpandedVersionContent(null)
    setSceneList(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/pitch-deck`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conceptId, storyline, format: buildFormatObject() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setPendingStoryline(null)
        setIsGeneratingPitchDeck(false)
        return
      }

      setPitchDeck(data)
    } catch {
      setErrorMessage(t.genericError)
      setPendingStoryline(null)
    }

    setIsGeneratingPitchDeck(false)
  }

  async function handleApproveClick() {
    setIsApproving(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/pitch-deck/${pitchDeck.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApproving(false)
        return
      }

      setPitchDeck(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApproving(false)
  }

  async function handleSubmitFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : feedbackText
    setIsSubmittingFeedback(true)
    setErrorMessage(null)
    setCharacterSheet(null)
    setThreeActStructure(null)
    setStructureHistory([])
    setExpandedVersionId(null)
    setExpandedVersionContent(null)
    setSceneList(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/pitch-deck/${pitchDeck.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingFeedback(false)
        return
      }

      setPitchDeck(data)
      setShowFeedbackForm(false)
      setFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingFeedback(false)
  }

  async function handleGenerateCharacterSheetClick() {
    setIsGeneratingCharacterSheet(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/character-sheet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pitchDeckId: pitchDeck.id }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingCharacterSheet(false)
        return
      }

      setCharacterSheet(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsGeneratingCharacterSheet(false)
  }

  async function handleApproveCharacterSheetClick() {
    setIsApprovingCharacterSheet(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/character-sheet/${characterSheet.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApprovingCharacterSheet(false)
        return
      }

      setCharacterSheet(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApprovingCharacterSheet(false)
  }

  async function handleSubmitCharacterSheetFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : characterSheetFeedbackText
    setIsSubmittingCharacterSheetFeedback(true)
    setErrorMessage(null)
    setThreeActStructure(null)
    setStructureHistory([])
    setSceneList(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/character-sheet/${characterSheet.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingCharacterSheetFeedback(false)
        return
      }

      setCharacterSheet(data)
      setShowCharacterSheetFeedbackForm(false)
      setCharacterSheetFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingCharacterSheetFeedback(false)
  }

  async function handleGenerateStructureClick() {
    setIsGeneratingStructure(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/three-act-structure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pitchDeckId: pitchDeck.id, skipCharacters: characterSheet?.status !== 'approved' }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingStructure(false)
        return
      }

      setThreeActStructure(data)
      loadStructureHistory(pitchDeck.id)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsGeneratingStructure(false)
  }

  async function handleLockStructureClick() {
    setIsLockingStructure(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/three-act-structure/${threeActStructure.id}/lock`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsLockingStructure(false)
        return
      }

      setThreeActStructure(data)
      loadStructureHistory(pitchDeck.id)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsLockingStructure(false)
  }

  async function handleSubmitStructureFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : structureFeedbackText
    setIsSubmittingStructureFeedback(true)
    setErrorMessage(null)
    setBitSheet(null)
    setSceneList(null)

    try {
      const response = await fetch(
        `${BACKEND_URL}/api/three-act-structure/${threeActStructure.id}/request-changes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ feedback }),
        }
      )
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingStructureFeedback(false)
        return
      }

      setThreeActStructure(data)
      setShowStructureFeedbackForm(false)
      setStructureFeedbackText('')
      loadStructureHistory(pitchDeck.id)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingStructureFeedback(false)
  }

  async function handleToggleVersionClick(id) {
    if (expandedVersionId === id) {
      setExpandedVersionId(null)
      setExpandedVersionContent(null)
      return
    }

    const response = await fetch(`${BACKEND_URL}/api/three-act-structure/${id}`)
    const data = await response.json()
    setExpandedVersionId(id)
    setExpandedVersionContent(data)
  }

  async function handleGenerateBitSheetClick() {
    setIsGeneratingBitSheet(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/bit-sheet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threeActStructureId: threeActStructure.id }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingBitSheet(false)
        return
      }

      setBitSheet(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsGeneratingBitSheet(false)
  }

  async function handleApproveBitSheetClick() {
    setIsApprovingBitSheet(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/bit-sheet/${bitSheet.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApprovingBitSheet(false)
        return
      }

      setBitSheet(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApprovingBitSheet(false)
  }

  async function handleSubmitBitSheetFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : bitSheetFeedbackText
    setIsSubmittingBitSheetFeedback(true)
    setErrorMessage(null)
    setSceneList(null)
    setScreenplayScenesByKey({})

    try {
      const response = await fetch(`${BACKEND_URL}/api/bit-sheet/${bitSheet.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingBitSheetFeedback(false)
        return
      }

      setBitSheet(data)
      setShowBitSheetFeedbackForm(false)
      setBitSheetFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingBitSheetFeedback(false)
  }

  async function handleGenerateSceneListClick() {
    setIsGeneratingSceneList(true)
    setErrorMessage(null)
    setScreenplayScenesByKey({})

    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bitSheet?.status === 'approved' ? { bitSheetId: bitSheet.id } : { threeActStructureId: threeActStructure.id, skipBitSheet: true }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingSceneList(false)
        return
      }

      if (data.autoBitSheet) setBitSheet(data.autoBitSheet) // made quietly because the Bit Sheet was skipped
      setSceneList(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsGeneratingSceneList(false)
  }

  async function handleApproveSceneListClick() {
    setIsApprovingSceneList(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-list/${sceneList.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApprovingSceneList(false)
        return
      }

      setSceneList(data)
      loadScreenplayScenes(data.id)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApprovingSceneList(false)
  }

  async function handleSubmitSceneListFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : sceneListFeedbackText
    setIsSubmittingSceneListFeedback(true)
    setErrorMessage(null)
    setScreenplayScenesByKey({})
    setShootSchedule(null)
    setCharacterAvailability({})
    setLocationAvailability({})

    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-list/${sceneList.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingSceneListFeedback(false)
        return
      }

      setSceneList(data)
      setShowSceneListFeedbackForm(false)
      setSceneListFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingSceneListFeedback(false)
  }

  // Admin: change the format / length after writing. Returns the server's
  // answer so the FormatEditor knows whether to offer "Re-plan from …".
  async function handleChangeFormat(format) {
    try {
      const response = await fetch(`${BACKEND_URL}/api/pitch-deck/${pitchDeck.id}/format`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format }),
      })
      const data = await response.json()
      if (!response.ok) return { error: data.error || t.genericError }

      if (data.mode === 'copied') {
        await loadProjectList()
        await loadProject(data.conceptId)
        setToastMessage(t.formatCopyDone)
        return data
      }

      setPitchDeck((previous) => ({ ...previous, format: data.format }))
      setSceneList((previous) => {
        if (!previous) return previous
        if (data.format.type === 'film') return { ...previous, targetMinutes: data.format.runtimeMinutes }
        return {
          ...previous,
          episodeScenes: (previous.episodeScenes ?? []).map((episode) => ({ ...episode, targetMinutes: data.format.episodeMinutes })),
        }
      })
      return data
    } catch {
      return { error: t.genericError }
    }
  }

  // The feedback the AI gets when the admin re-plans a stage for a new length.
  function replanFeedbackForFormat(format) {
    const length = format?.type === 'film'
      ? `The film's target runtime is now ${format.runtimeMinutes} minutes.`
      : `Each of the ${format?.episodeCount} episodes is now ${format?.episodeMinutes} minutes long.`
    return `${length} Re-plan this to fit the new length: keep the same story, characters, key moments and ending, and add or trim material (scenes, beats, subplots) so it genuinely fills — but does not overrun — the new runtime.`
  }

  function handleReplanForFormat(stage) {
    const feedback = replanFeedbackForFormat(pitchDeck.format)
    if (stage === 'structure') {
      setMovieFocusedStage('bitsheet')
      handleSubmitStructureFeedbackClick(feedback)
    } else if (stage === 'bitsheet') {
      setMovieFocusedStage('bitsheet')
      handleSubmitBitSheetFeedbackClick(feedback)
    } else if (stage === 'scenelist') {
      setMovieFocusedStage('screenplay')
      handleSubmitSceneListFeedbackClick(feedback)
    }
  }

  async function handleGenerateBreakdownClick() {
    if (!conceptId) {
      setErrorMessage(t.genericError)
      return
    }

    breakdownPollCancelRef.current = false
    setIsGeneratingBreakdown(true)
    setErrorMessage(null)
    setToastMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneListId: sceneList.id }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingBreakdown(false)
        return
      }

      // A long script's first breakdown can take several minutes (a first
      // pass plus 5 concurrent per-category refinement calls) — the server
      // now kicks it off and responds right away instead of holding the
      // request open, so pick up the finished result by polling the
      // project's own data instead of waiting on this one response.
      await pollForScriptBreakdown(conceptId, null, setIsGeneratingBreakdown)
    } catch {
      setErrorMessage(t.genericError)
      setIsGeneratingBreakdown(false)
    }
  }

  function handleCancelBreakdownPollClick() {
    breakdownPollCancelRef.current = true
    setIsGeneratingBreakdown(false)
    setIsGeneratingAdSheet(false)
  }

  // Shared by both "Analyze Script" (afterBreakdownId=null — any breakdown
  // showing up is the new one) and "Generate AD Sheet" (a breakdown already
  // exists, so this waits for a NEWER row specifically, since otherwise
  // it'd resolve instantly against the one already there).
  async function pollForScriptBreakdown(pollConceptId, afterBreakdownId, setIsBusy) {
    const pollIntervalMs = 5000
    const maxAttempts = 240 // 20 minutes

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs))
      if (breakdownPollCancelRef.current) return

      try {
        const response = await fetch(`${BACKEND_URL}/api/concepts/${pollConceptId}/full`)
        if (response.ok) {
          const data = await response.json()
          if (data.scriptBreakdown && (afterBreakdownId == null || data.scriptBreakdown.id !== afterBreakdownId)) {
            setScriptBreakdown(data.scriptBreakdown)
            setIsBusy(false)
            return
          }
        }
      } catch {
        // A single missed poll isn't fatal — just try again next tick.
      }
    }

    setErrorMessage(t.breakdownTimedOutError)
    setIsBusy(false)
  }

  async function handleGenerateAdSheetClick() {
    if (!conceptId) {
      setErrorMessage(t.genericError)
      return
    }

    breakdownPollCancelRef.current = false
    setIsGeneratingAdSheet(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/generate-ad-sheet`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingAdSheet(false)
        return
      }

      // Same batched-and-sequential background job as Analyze Script — see
      // that handler's comment — so this also polls for the new row
      // instead of waiting on one long-lived request.
      // Follows the job itself (not just "did a new row appear"): a failure shows its real reason right away instead of the button
      // spinning for 20 minutes, and an interrupted job (server restarted) is noticed.
      const breakdownId = scriptBreakdown.id
      let lost = 0
      for (let attempt = 0; attempt < 400; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 4000))
        if (breakdownPollCancelRef.current) return
        let job = { status: 'running' }
        try {
          const statusResponse = await fetch(`${BACKEND_URL}/api/script-breakdown/${breakdownId}/ad-sheet-status`)
          if (statusResponse.ok) job = await statusResponse.json()
        } catch {
          // one missed check is not fatal
        }
        if (job.status === 'none') {
          lost += 1
          if (lost >= 15) { setErrorMessage('The AD sheet job was interrupted (the server may have restarted). Please press "Make the AD scene breakdown sheet" again.'); setIsGeneratingAdSheet(false); return }
          continue
        }
        lost = 0
        if (job.status === 'running') {
          setAdSheetProgress(`${job.notice ? `${job.notice} ` : ''}${job.parts > 0 ? `Analysing the scenes: part ${job.partsDone} of ${job.parts} done. A long script can take 10–20 minutes — you can leave this page open.` : job.stage ? `${job.stage.charAt(0).toUpperCase()}${job.stage.slice(1)}…` : ''}`)
          continue
        }
        setAdSheetProgress('')
        if (job.status === 'error') { setErrorMessage(job.error || t.genericError); setIsGeneratingAdSheet(false); return }
        const fullResponse = await fetch(`${BACKEND_URL}/api/concepts/${conceptId}/full`)
        if (fullResponse.ok) {
          const fullData = await fullResponse.json()
          if (fullData.scriptBreakdown) setScriptBreakdown(fullData.scriptBreakdown)
        }
        if (job.warning) setErrorMessage(job.warning)
        setIsGeneratingAdSheet(false)
        return
      }
      setErrorMessage(t.breakdownTimedOutError)
      setIsGeneratingAdSheet(false)
    } catch {
      setErrorMessage(t.genericError)
      setIsGeneratingAdSheet(false)
    }
  }

  async function handleApproveBreakdownClick() {
    setIsApprovingBreakdown(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApprovingBreakdown(false)
        return
      }

      setScriptBreakdown(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApprovingBreakdown(false)
  }

  async function handleSubmitBreakdownFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : breakdownFeedbackText
    setIsSubmittingBreakdownFeedback(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingBreakdownFeedback(false)
        return
      }

      setScriptBreakdown(data)
      setShowBreakdownFeedbackForm(false)
      setBreakdownFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingBreakdownFeedback(false)
  }

  async function handleReanalyzeCategoryClick(category) {
    setReanalyzingCategory(category)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/reanalyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setReanalyzingCategory(null)
        return
      }

      setScriptBreakdown(data)
      setEditingBreakdownCategory(null)
    } catch {
      setErrorMessage(t.genericError)
    }

    setReanalyzingCategory(null)
  }

  function blankBreakdownItem(category) {
    if (category === 'locationList') {
      return { location: { en: '', or: '', hi: '' }, intExt: 'INT', sceneCount: 1, notes: { en: '', or: '', hi: '' } }
    }
    if (category === 'costumes') {
      return { character: '', description: { en: '', or: '', hi: '' } }
    }
    if (category === 'artistList') {
      return { label: '', notes: { en: '', or: '', hi: '' }, age: 'Unspecified', gender: 'Unspecified' }
    }
    return { label: '', notes: { en: '', or: '', hi: '' } }
  }

  function handleStartEditCategory(category) {
    setEditingBreakdownCategory(category)
    const items = JSON.parse(JSON.stringify(scriptBreakdown[category] ?? []))
    // Older breakdown items generated before Hindi support may be missing
    // the `hi` key entirely — backfill it so the edit inputs stay controlled.
    items.forEach((item) => {
      if (item.location) item.location.hi = item.location.hi ?? ''
      if (item.notes) item.notes.hi = item.notes.hi ?? ''
      if (item.description) item.description.hi = item.description.hi ?? ''
    })
    setBreakdownCategoryDraft(items)
  }

  function handleCancelEditCategory() {
    setEditingBreakdownCategory(null)
    setBreakdownCategoryDraft([])
  }

  function handleAddBreakdownDraftItem() {
    setBreakdownCategoryDraft([...breakdownCategoryDraft, blankBreakdownItem(editingBreakdownCategory)])
  }

  function handleRemoveBreakdownDraftItem(index) {
    setBreakdownCategoryDraft(breakdownCategoryDraft.filter((_, i) => i !== index))
  }

  function handleBreakdownDraftFieldChange(index, updater) {
    setBreakdownCategoryDraft(
      breakdownCategoryDraft.map((item, i) => (i === index ? updater(item) : item))
    )
  }

  // The link between a cast/location entry and its breakdown item is just a
  // plain string match (character_name), not a foreign key — so renaming an
  // item during edit would otherwise silently strand its already-confirmed
  // artist/location. Detects renames by comparing the old and new label at
  // each index (best-effort: only meaningful when items were edited in
  // place, not reordered/added/removed in the same save) and re-points the
  // matching crew_members rows to the new name.
  async function propagateBreakdownRenames(category, previousItems, nextItems) {
    const crewCategory = category === 'artistList' ? 'artist' : category === 'locationList' ? 'location' : null
    if (!crewCategory) return

    const getLabel = (item) => (category === 'artistList' ? item.label : item.location.en)
    const renames = []
    previousItems.forEach((prevItem, index) => {
      const nextItem = nextItems[index]
      if (!nextItem) return
      const oldName = getLabel(prevItem)
      const newName = getLabel(nextItem)
      if (oldName && newName && oldName !== newName) renames.push({ oldName, newName })
    })
    if (renames.length === 0) return

    for (const { oldName, newName } of renames) {
      await fetch(`${BACKEND_URL}/api/crew/rename-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneListId: sceneList.id, category: crewCategory, oldName, newName }),
      }).catch(() => {})
    }

    setCrewMembers((prev) =>
      prev.map((member) => {
        const rename = renames.find((r) => r.oldName === member.characterName && member.category === crewCategory)
        return rename ? { ...member, characterName: rename.newName } : member
      })
    )
  }

  async function handleSaveBreakdownEditsClick() {
    setIsSavingBreakdownEdits(true)
    setErrorMessage(null)

    const content = {
      artistList: scriptBreakdown.artistList,
      locationList: scriptBreakdown.locationList,
      props: scriptBreakdown.props,
      costumes: scriptBreakdown.costumes,
      art: scriptBreakdown.art,
      [editingBreakdownCategory]: breakdownCategoryDraft,
    }

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSavingBreakdownEdits(false)
        return
      }

      await propagateBreakdownRenames(editingBreakdownCategory, scriptBreakdown[editingBreakdownCategory] ?? [], breakdownCategoryDraft)

      setScriptBreakdown(data)
      setEditingBreakdownCategory(null)
      setBreakdownCategoryDraft([])
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSavingBreakdownEdits(false)
  }

  async function handleAddMissingCharacterClick() {
    if (!newCastCharacterName.trim()) return
    setIsAddingCastCharacter(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/add-character`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: newCastCharacterName.trim() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsAddingCastCharacter(false)
        return
      }

      setScriptBreakdown(data)
      setNewCastCharacterName('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsAddingCastCharacter(false)
  }

  async function handleFindMissingCharactersClick() {
    setIsFindingMissingCharacters(true)
    setErrorMessage(null)
    setFoundMissingCharacters(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/find-missing-characters`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsFindingMissingCharacters(false)
        return
      }

      setScriptBreakdown(data)
      setFoundMissingCharacters(data.addedCharacters ?? [])
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsFindingMissingCharacters(false)
  }

  async function handleClassifyCastCategoriesClick() {
    setIsClassifyingCastCategories(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/classify-cast-categories`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsClassifyingCastCategories(false)
        return
      }

      setScriptBreakdown(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsClassifyingCastCategories(false)
  }

  async function handleClassifyEpisodeNumbersClick() {
    setIsClassifyingEpisodeNumbers(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/classify-episode-numbers`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsClassifyingEpisodeNumbers(false)
        return
      }

      setScriptBreakdown(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsClassifyingEpisodeNumbers(false)
  }

  async function handleGenerateCostumeRecommendationClick(characterName) {
    setGeneratingCostumeRecommendationFor(characterName)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/generate-costume-recommendation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character: characterName }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setGeneratingCostumeRecommendationFor(null)
        return
      }

      setScriptBreakdown(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setGeneratingCostumeRecommendationFor(null)
  }

  async function handleApproveCostumeRecommendationClick(characterName) {
    setApprovingCostumeRecommendationFor(characterName)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/approve-costume-recommendation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character: characterName }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setApprovingCostumeRecommendationFor(null)
        return
      }

      setScriptBreakdown(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setApprovingCostumeRecommendationFor(null)
  }

  function handleStartEditCostumeSets(characterName, currentSets) {
    setEditingCostumeSetsFor(characterName)
    setCostumeSetsDraft(
      currentSets.map((s) => ({ category: s.category, quantity: String(s.quantity), reasonEn: s.reason?.en ?? '' }))
    )
  }

  function handleCancelEditCostumeSets() {
    setEditingCostumeSetsFor(null)
    setCostumeSetsDraft([])
  }

  function handleCostumeSetDraftFieldChange(index, field, value) {
    setCostumeSetsDraft((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)))
  }

  function handleAddCostumeSetRow() {
    setCostumeSetsDraft((prev) => [...prev, { category: '', quantity: '1', reasonEn: '' }])
  }

  function handleRemoveCostumeSetRow(index) {
    setCostumeSetsDraft((prev) => prev.filter((_, i) => i !== index))
  }

  async function handleSaveCostumeSetsClick(characterName) {
    const cleanSets = costumeSetsDraft.filter((row) => row.category.trim())
    setIsSavingCostumeSets(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/set-costume-recommendation-sets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          character: characterName,
          sets: cleanSets.map((row) => ({ category: row.category.trim(), quantity: Number(row.quantity) || 1, reasonEn: row.reasonEn.trim() })),
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSavingCostumeSets(false)
        return
      }

      setScriptBreakdown(data)
      setEditingCostumeSetsFor(null)
      setCostumeSetsDraft([])
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSavingCostumeSets(false)
  }

  function renderBreakdownCategory(category, headingKey) {
    const items = scriptBreakdown[category] ?? []
    const isEditing = editingBreakdownCategory === category
    const isReanalyzing = reanalyzingCategory === category
    const isCategoryExpanded = Boolean(expandedBreakdownCategories[category])

    return (
      <div className="breakdown-category" key={category}>
        <div className="breakdown-category-header">
          <button className="breakdown-item-toggle breakdown-category-toggle" onClick={() => toggleBreakdownCategory(category)}>
            <span className={isCategoryExpanded ? 'breakdown-item-chevron expanded' : 'breakdown-item-chevron'}>▸</span>
            <h4>
              {t[headingKey]} <span className="breakdown-item-meta">({items.length})</span>
            </h4>
          </button>
          <div className="breakdown-category-actions">
            <DownloadChoiceButton
              t={t}
              label={t.downloadLabel}
              pdfUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export?category=${category}&lang=${language}`}
              excelUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export-excel?category=${category}&lang=${language}`}
            />
            {!isEditing && canAnalyzeScript && (
              <>
                <button
                  className="breakdown-action-button"
                  onClick={() => handleReanalyzeCategoryClick(category)}
                  disabled={reanalyzingCategory !== null}
                >
                  {isReanalyzing ? t.reanalyzingLabel : t.reanalyzeButton}
                </button>
                <button
                  className="breakdown-action-button"
                  onClick={() => handleStartEditCategory(category)}
                  disabled={reanalyzingCategory !== null}
                >
                  {t.editButton}
                </button>
              </>
            )}
          </div>
        </div>

        <AnalyzingProgressBar active={isReanalyzing} label={t.reanalyzingLabel} estimatedSeconds={20} />

        {!isEditing && isCategoryExpanded && items.length > 1 && (
          <button
            className="breakdown-action-button breakdown-expand-all-button"
            onClick={() => {
              const allKeys = items.map((_, index) => `${category}:${index}`)
              const allExpanded = allKeys.every((key) => expandedBreakdownItems[key])
              setExpandedBreakdownItems((prev) => {
                const next = { ...prev }
                allKeys.forEach((key) => {
                  next[key] = !allExpanded
                })
                return next
              })
            }}
          >
            {items.every((_, index) => expandedBreakdownItems[`${category}:${index}`]) ? t.collapseAllButton : t.expandAllButton}
          </button>
        )}

        {!isEditing &&
          isCategoryExpanded &&
          (category === 'artistList'
            ? items
                .map((item, originalIndex) => ({ item, originalIndex }))
                .sort((a, b) => (CAST_TIER_GROUP_ORDER[castTierGroup(a.item)] ?? -1) - (CAST_TIER_GROUP_ORDER[castTierGroup(b.item)] ?? -1))
            : items.map((item, originalIndex) => ({ item, originalIndex }))
          ).map(({ item, originalIndex }, sortedIndex, sortedArray) => {
            const index = originalIndex
            const itemKey = `${category}:${index}`
            const tierGroup = category === 'artistList' ? castTierGroup(item) : null
            const showCastCategoryHeader =
              category === 'artistList' && (sortedIndex === 0 || castTierGroup(sortedArray[sortedIndex - 1].item) !== tierGroup)
            // Extras/juniors share ONE coordinator slot instead of being cast
            // individually; non-speaking characters aren't cast at all — so
            // "finalized" for either group isn't about THIS specific item.
            const isExtraTier = tierGroup === 'extra'
            const isNonSpeakingTier = tierGroup === 'non_speaking'
            const isExpanded = Boolean(expandedBreakdownItems[itemKey])
            const isCastFinalized =
              category === 'artistList' &&
              (isExtraTier
                ? crewMembers.some((m) => m.category === 'artist' && m.characterName === JUNIOR_ARTIST_COORDINATOR_KEY)
                : crewMembers.some((m) => m.category === 'artist' && m.characterName === item.label))
            const isLocationFinalized =
              category === 'locationList' &&
              crewMembers.some((m) => m.category === 'location' && m.characterName === item.location.en)

            // Same wrapped/pending/in-progress classification as the Shoot
            // Schedule's Artist-Wise Summary (and its PDF) — cross-referenced
            // here too so a character's shoot status is visible right where
            // casting happens, not only on the separate schedule page.
            let shootStatus = null
            if (category === 'artistList' && shootSchedule?.artistSchedule && shootSchedule?.scheduleDays) {
              const entry = shootSchedule.artistSchedule.find((e) => e.character.toLowerCase() === item.label.toLowerCase())
              if (entry) {
                const completedByDayNumber = Object.fromEntries(shootSchedule.scheduleDays.map((d) => [d.dayNumber, Boolean(d.completed)]))
                const completedFlags = entry.days.map((d) => completedByDayNumber[d.dayNumber])
                shootStatus = completedFlags.every(Boolean) ? 'wrapped' : completedFlags.every((c) => !c) ? 'pending' : 'in-progress'
              }
            }

            return (
              <Fragment key={index}>
                {showCastCategoryHeader && (
                  <p className="cast-category-header">{castTierGroupLabel(tierGroup, t)}</p>
                )}
                {showCastCategoryHeader && isExtraTier && (
                  <div className="junior-artist-coordinator">
                    <strong>{t.juniorArtistCoordinatorHeading}</strong>
                    <p className="breakdown-item-meta">{t.juniorArtistCoordinatorHint}</p>
                    <InlineCastAttachment
                      category="artist"
                      linkKey={JUNIOR_ARTIST_COORDINATOR_KEY}
                      members={crewMembers.filter((m) => m.category === 'artist' && m.characterName === JUNIOR_ARTIST_COORDINATOR_KEY)}
                      onAdd={handleAddCrewMember}
                      onUpdate={handleUpdateCrewMember}
                      onDelete={handleDeleteCrewMember}
                      isAdding={isAddingCrew}
                      deletingId={crewDeletingId}
                      updatingId={crewUpdatingId}
                      t={t}
                      BACKEND_URL={BACKEND_URL}
                      canEdit={canEditProduction}
                      googleConnected={googleConnected}
                      googleContacts={googleContacts}
                      isLoadingGoogleContacts={isLoadingGoogleContacts}
                      onLoadGoogleContacts={loadGoogleContacts}
                      onAddFromContact={handleAddCrewMemberFromContact}
                      sceneListId={sceneList.id}
                      language={language}
                      projectTitle={projectTitle}
                    />
                  </div>
                )}
                <div className="breakdown-item">
                <button className="breakdown-item-toggle" onClick={() => toggleBreakdownItem(itemKey)}>
                  <span className={isExpanded ? 'breakdown-item-chevron expanded' : 'breakdown-item-chevron'}>▸</span>
                  {category === 'locationList' ? (
                    <>
                      <strong>{item.location[language]}</strong>{' '}
                      <span className="breakdown-item-meta">
                        ({item.intExt} — {item.sceneCount} {t.scenesLabel})
                      </span>
                      {formatEpisodeNumbers(item, t) && (
                        <span className="breakdown-item-episodes">{formatEpisodeNumbers(item, t)}</span>
                      )}
                      <span className={isLocationFinalized ? 'breakdown-item-chip finalized' : 'breakdown-item-chip pending'}>
                        {isLocationFinalized ? '✓' : '…'}
                      </span>
                    </>
                  ) : category === 'costumes' ? (
                    <>
                      <strong>{item.character}</strong>
                      {formatEpisodeNumbers(item, t) && (
                        <span className="breakdown-item-episodes">{' '}{formatEpisodeNumbers(item, t)}</span>
                      )}
                    </>
                  ) : category === 'artistList' ? (
                    <>
                      <strong className={shootStatus ? `artist-name-${shootStatus}` : ''}>{item.label}</strong>{' '}
                      <span className="breakdown-item-meta">
                        ({genderText(item.gender, t)}, {item.age || t.unspecifiedLabel})
                      </span>
                      {formatEpisodeNumbers(item, t) && (
                        <span className="breakdown-item-episodes">{formatEpisodeNumbers(item, t)}</span>
                      )}
                      {shootStatus && (
                        <span className={`artist-schedule-status-chip ${shootStatus}`}>
                          {shootStatus === 'wrapped' ? t.artistStatusWrappedLabel : shootStatus === 'in-progress' ? t.artistStatusInProgressLabel : t.artistStatusPendingLabel}
                        </span>
                      )}
                      {!isNonSpeakingTier && (
                        <span className={isCastFinalized ? 'breakdown-item-chip finalized' : 'breakdown-item-chip pending'}>
                          {isCastFinalized ? '✓' : '…'}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <strong>{item.label}</strong>
                      {formatEpisodeNumbers(item, t) && (
                        <span className="breakdown-item-episodes">{' '}{formatEpisodeNumbers(item, t)}</span>
                      )}
                    </>
                  )}
                </button>

                {isExpanded && (
                  <>
                    <p>{category === 'costumes' ? item.description[language] : item.notes[language]}</p>

                    {/* Lead/Sidekick only — Extras/Juniors share ONE coordinator
                        slot above instead (see isExtraTier block), and
                        non-speaking characters aren't cast at all. */}
                    {category === 'artistList' && !isExtraTier && !isNonSpeakingTier && (
                      <InlineCastAttachment
                        category="artist"
                        linkKey={item.label}
                        members={crewMembers.filter((m) => m.category === 'artist' && m.characterName === item.label)}
                        onAdd={handleAddCrewMember}
                        onUpdate={handleUpdateCrewMember}
                        onDelete={handleDeleteCrewMember}
                        isAdding={isAddingCrew}
                        deletingId={crewDeletingId}
                        updatingId={crewUpdatingId}
                        t={t}
                        BACKEND_URL={BACKEND_URL}
                        canEdit={canEditProduction}
                        googleConnected={googleConnected}
                        googleContacts={googleContacts}
                        isLoadingGoogleContacts={isLoadingGoogleContacts}
                        onLoadGoogleContacts={loadGoogleContacts}
                        onAddFromContact={handleAddCrewMemberFromContact}
                        sceneListId={sceneList.id}
                        language={language}
                        projectTitle={projectTitle}
                      />
                    )}
                    {category === 'locationList' && (
                      <InlineCastAttachment
                        category="location"
                        linkKey={item.location.en}
                        members={crewMembers.filter((m) => m.category === 'location' && m.characterName === item.location.en)}
                        onAdd={handleAddCrewMember}
                        onUpdate={handleUpdateCrewMember}
                        onDelete={handleDeleteCrewMember}
                        isAdding={isAddingCrew}
                        deletingId={crewDeletingId}
                        updatingId={crewUpdatingId}
                        t={t}
                        BACKEND_URL={BACKEND_URL}
                        canEdit={canEditProduction}
                      />
                    )}
                    {category === 'costumes' &&
                      (() => {
                        const rec = scriptBreakdown.costumeRecommendations?.find(
                          (r) => r.character.toLowerCase() === item.character.toLowerCase()
                        )
                        const isGeneratingThis = generatingCostumeRecommendationFor === item.character
                        const isApprovingThis = approvingCostumeRecommendationFor === item.character
                        const isEditingSetsHere = editingCostumeSetsFor === item.character

                        if (!rec) {
                          return (
                            canEditProduction && (
                              <>
                                <button
                                  className="breakdown-action-button costume-recommendation-trigger"
                                  onClick={() => handleGenerateCostumeRecommendationClick(item.character)}
                                  disabled={isGeneratingThis || !scriptBreakdown.adSheet?.length}
                                  title={!scriptBreakdown.adSheet?.length ? t.costumeRecommendationsNeedsAdSheetHint : undefined}
                                >
                                  {isGeneratingThis ? t.generatingCostumeRecommendationsLabel : t.generateCostumeRecommendationsButton}
                                </button>
                                <AnalyzingProgressBar active={isGeneratingThis} label={t.generatingCostumeRecommendationsLabel} estimatedSeconds={20} />
                              </>
                            )
                          )
                        }

                        return (
                          <div className="costume-recommendation-inline">
                            <strong>{t.costumeRecommendationsHeading}</strong>{' '}
                            <span className="breakdown-item-meta">
                              ({rec.totalScenes} {t.scenesLabel})
                            </span>
                            {rec.approved && <span className="costume-recommendation-approved-badge">{t.costumeApprovedBadge}</span>}

                            {!isEditingSetsHere && (
                              <ul className="costume-recommendation-sets">
                                {rec.sets.map((set, i) => (
                                  <li key={i}>
                                    <strong>{set.quantity}×</strong> {set.category}
                                    {set.reason?.[language] && <span className="costume-recommendation-reason"> — {set.reason[language]}</span>}
                                  </li>
                                ))}
                              </ul>
                            )}

                            {isEditingSetsHere && (
                              <div className="costume-set-edit-list">
                                {costumeSetsDraft.map((row, i) => (
                                  <div className="costume-set-edit-row" key={i}>
                                    <MicInput
                                      placeholder={t.costumeSetCategoryPlaceholder}
                                      value={row.category}
                                      onChange={(e) => handleCostumeSetDraftFieldChange(i, 'category', e.target.value)}
                                    />
                                    <input
                                      type="number"
                                      min="1"
                                      placeholder={t.costumeSetQuantityPlaceholder}
                                      value={row.quantity}
                                      onChange={(e) => handleCostumeSetDraftFieldChange(i, 'quantity', e.target.value)}
                                    />
                                    <MicInput
                                      placeholder={t.costumeSetReasonPlaceholder}
                                      value={row.reasonEn}
                                      onChange={(e) => handleCostumeSetDraftFieldChange(i, 'reasonEn', e.target.value)}
                                    />
                                    <button
                                      className="costume-set-remove-button"
                                      onClick={() => handleRemoveCostumeSetRow(i)}
                                      title={t.removeCostumeSetButton}
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ))}
                                <div className="costume-recommendation-controls">
                                  <button className="breakdown-action-button" onClick={handleAddCostumeSetRow}>
                                    {t.addCostumeSetButton}
                                  </button>
                                  <button
                                    className="choose-button"
                                    onClick={() => handleSaveCostumeSetsClick(item.character)}
                                    disabled={isSavingCostumeSets}
                                  >
                                    {isSavingCostumeSets ? t.applyingLabel : t.saveButton}
                                  </button>
                                  <button className="cancel-button" onClick={handleCancelEditCostumeSets} disabled={isSavingCostumeSets}>
                                    {t.cancelEditButton}
                                  </button>
                                </div>
                              </div>
                            )}

                            {canEditProduction && !rec.approved && !isEditingSetsHere && (
                              <div className="costume-recommendation-controls">
                                <button
                                  className="breakdown-action-button"
                                  onClick={() => handleGenerateCostumeRecommendationClick(item.character)}
                                  disabled={isGeneratingThis}
                                >
                                  {isGeneratingThis ? t.generatingCostumeRecommendationsLabel : t.regenerateCostumeRecommendationButton}
                                </button>
                                <button
                                  className="breakdown-action-button"
                                  onClick={() => handleStartEditCostumeSets(item.character, rec.sets)}
                                >
                                  {t.editCostumeSetsButton}
                                </button>
                                <button
                                  className="choose-button"
                                  onClick={() => handleApproveCostumeRecommendationClick(item.character)}
                                  disabled={isApprovingThis}
                                >
                                  {isApprovingThis ? t.applyingLabel : t.approveCostumeButton}
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                  </>
                )}
                </div>
              </Fragment>
            )
          })}

        {!isEditing && isCategoryExpanded && category === 'artistList' && canEditProduction && (
          <div className="add-missing-character-form">
            <MicInput
              placeholder={t.missingCharacterNamePlaceholder}
              value={newCastCharacterName}
              onChange={(e) => setNewCastCharacterName(e.target.value)}
            />
            <button
              className="breakdown-action-button"
              onClick={handleAddMissingCharacterClick}
              disabled={isAddingCastCharacter || !newCastCharacterName.trim()}
            >
              {isAddingCastCharacter ? t.addingCharacterLabel : t.addMissingCharacterButton}
            </button>
            {canAnalyzeScript && (
              <button
                className="breakdown-action-button"
                onClick={handleFindMissingCharactersClick}
                disabled={isFindingMissingCharacters}
                title={t.findMissingCharactersHint}
              >
                {isFindingMissingCharacters ? t.findingMissingCharactersLabel : t.findMissingCharactersButton}
              </button>
            )}
            {canAnalyzeScript && (
              <button
                className="breakdown-action-button"
                onClick={handleClassifyCastCategoriesClick}
                disabled={isClassifyingCastCategories}
                title={t.classifyCastCategoriesHint}
              >
                {isClassifyingCastCategories ? t.classifyingCastCategoriesLabel : t.classifyCastCategoriesButton}
              </button>
            )}
            <AnalyzingProgressBar active={isFindingMissingCharacters} label={t.findingMissingCharactersLabel} estimatedSeconds={25} />
            <AnalyzingProgressBar active={isClassifyingCastCategories} label={t.classifyingCastCategoriesLabel} estimatedSeconds={20} />
          </div>
        )}

        {!isEditing && isCategoryExpanded && category === 'artistList' && foundMissingCharacters !== null && (
          <p className="sidebar-section-note">
            {foundMissingCharacters.length > 0
              ? `${t.foundMissingCharactersLabel}: ${foundMissingCharacters.join(', ')}`
              : t.noMissingCharactersFoundLabel}
          </p>
        )}

        {isEditing && (
          <div className="breakdown-edit-list">
            {breakdownCategoryDraft.map((item, index) => (
              <div key={index} className="breakdown-edit-row">
                {category === 'locationList' ? (
                  <>
                    <div className="breakdown-edit-field-pair">
                      <MicInput
                        placeholder={t.breakdownLocationEnPlaceholder}
                        value={item.location.en}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            location: { ...it.location, en: e.target.value },
                          }))
                        }
                      />
                      <MicInput
                        placeholder="ସ୍ଥାନ (OR)"
                        value={item.location.or}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            location: { ...it.location, or: e.target.value },
                          }))
                        }
                      />
                      <MicInput
                        placeholder="स्थान (HI)"
                        value={item.location.hi}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            location: { ...it.location, hi: e.target.value },
                          }))
                        }
                      />
                    </div>
                    <div className="breakdown-edit-field-pair">
                      <select
                        value={item.intExt}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({ ...it, intExt: e.target.value }))
                        }
                      >
                        <option value="INT">INT</option>
                        <option value="EXT">EXT</option>
                      </select>
                      <input
                        type="number"
                        min="1"
                        placeholder={t.sceneCountLabel}
                        value={item.sceneCount}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            sceneCount: Number(e.target.value) || 1,
                          }))
                        }
                      />
                    </div>
                    <div className="breakdown-edit-field-pair">
                      <MicTextarea
                        placeholder={t.breakdownNotesEnPlaceholder}
                        value={item.notes.en}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, en: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="ମନ୍ତବ୍ୟ (OR)"
                        value={item.notes.or}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, or: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="टिप्पणी (HI)"
                        value={item.notes.hi}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, hi: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </>
                ) : category === 'costumes' ? (
                  <>
                    <MicInput
                      placeholder="Character"
                      value={item.character}
                      onChange={(e) =>
                        handleBreakdownDraftFieldChange(index, (it) => ({ ...it, character: e.target.value }))
                      }
                    />
                    <div className="breakdown-edit-field-pair">
                      <MicTextarea
                        placeholder="Description (EN)"
                        value={item.description.en}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            description: { ...it.description, en: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="ବିବରଣୀ (OR)"
                        value={item.description.or}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            description: { ...it.description, or: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="विवरण (HI)"
                        value={item.description.hi}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            description: { ...it.description, hi: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </>
                ) : category === 'artistList' ? (
                  <>
                    <MicInput
                      placeholder={t.breakdownLabelPlaceholder}
                      value={item.label}
                      onChange={(e) =>
                        handleBreakdownDraftFieldChange(index, (it) => ({ ...it, label: e.target.value }))
                      }
                    />
                    <div className="breakdown-edit-field-pair">
                      <MicInput
                        placeholder={t.ageLabel}
                        value={item.age || ''}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({ ...it, age: e.target.value }))
                        }
                      />
                      <select
                        value={item.gender || 'Unspecified'}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({ ...it, gender: e.target.value }))
                        }
                      >
                        <option value="Male">{t.genderMaleLabel}</option>
                        <option value="Female">{t.genderFemaleLabel}</option>
                        <option value="Unspecified">{t.unspecifiedLabel}</option>
                      </select>
                    </div>
                    <div className="breakdown-edit-field-pair">
                      <MicTextarea
                        placeholder={t.breakdownNotesEnPlaceholder}
                        value={item.notes.en}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, en: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="ମନ୍ତବ୍ୟ (OR)"
                        value={item.notes.or}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, or: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="टिप्पणी (HI)"
                        value={item.notes.hi}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, hi: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <MicInput
                      placeholder={t.breakdownLabelPlaceholder}
                      value={item.label}
                      onChange={(e) =>
                        handleBreakdownDraftFieldChange(index, (it) => ({ ...it, label: e.target.value }))
                      }
                    />
                    <div className="breakdown-edit-field-pair">
                      <MicTextarea
                        placeholder={t.breakdownNotesEnPlaceholder}
                        value={item.notes.en}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, en: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="ମନ୍ତବ୍ୟ (OR)"
                        value={item.notes.or}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, or: e.target.value },
                          }))
                        }
                      />
                      <MicTextarea
                        placeholder="टिप्पणी (HI)"
                        value={item.notes.hi}
                        onChange={(e) =>
                          handleBreakdownDraftFieldChange(index, (it) => ({
                            ...it,
                            notes: { ...it.notes, hi: e.target.value },
                          }))
                        }
                      />
                    </div>
                  </>
                )}
                <button className="breakdown-remove-button" onClick={() => handleRemoveBreakdownDraftItem(index)}>
                  {t.removeItemButton}
                </button>
              </div>
            ))}

            <div className="breakdown-edit-controls">
              <button className="import-export-button" onClick={handleAddBreakdownDraftItem}>
                {t.addItemButton}
              </button>
              <button className="choose-button" onClick={handleSaveBreakdownEditsClick} disabled={isSavingBreakdownEdits}>
                {isSavingBreakdownEdits ? t.savingChangesLabel : t.saveChangesButton}
              </button>
              <button className="cancel-button" onClick={handleCancelEditCategory} disabled={isSavingBreakdownEdits}>
                {t.cancelEditButton}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  async function handleGenerateScheduleClick() {
    setIsGeneratingSchedule(true)
    setErrorMessage(null)

    const scheduleCharacterNames = characterSheet?.characters?.map((c) => c.name) ?? sceneList.characterNames ?? []
    const availability = {
      characters: scheduleCharacterNames.map((name) => ({
        name,
        ...(characterAvailability[name] ?? { availableDates: '', unknown: false }),
      })),
      locations: extractUniqueLocations(sceneList).map((location) => ({
        location: location.en,
        ...(locationAvailability[location.en] ?? { availableDates: '', unknown: false }),
      })),
      startDate: scheduleStartDate,
    }

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sceneListId: sceneList.id,
          availability,
          targetDays: Number(scheduleTargetDays) || null,
          specialInstructions: scheduleSpecialInstructions,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsGeneratingSchedule(false)
        return
      }

      setShootSchedule(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsGeneratingSchedule(false)
  }

  async function handleParseDayCompletionClick(day) {
    if (!dayCompletionReportText.trim()) return
    setIsParsingDayCompletion(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${sceneList.id}/parse-day-completion`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dayNumber: day.dayNumber,
          reportText: dayCompletionReportText,
          extraReportText: extraSceneReportText,
        }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsParsingDayCompletion(false)
        return
      }

      const selections = {}
      day.sceneRefs.forEach((_, index) => {
        selections[index] = data.completedIndexes.includes(index)
      })
      setShotSceneSelections(selections)
      const extraSelections = {}
      ;(data.extraMatches ?? []).forEach((m) => {
        extraSelections[`${m.dayNumber}-${m.index}`] = true
      })
      setExtraSceneSelections(extraSelections)
      setDayCompletionParseResult(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsParsingDayCompletion(false)
  }

  async function handleConfirmDayShotClick(day) {
    setIsRecordingShotDay(true)
    setErrorMessage(null)

    const extraSceneRefs = Object.entries(extraSceneSelections)
      .filter(([, checked]) => checked)
      .map(([key]) => {
        const [dayNumberStr, indexStr] = key.split('-')
        const otherDay = shootSchedule.scheduleDays.find((d) => d.dayNumber === Number(dayNumberStr))
        return otherDay?.sceneRefs?.[Number(indexStr)]
      })
      .filter(Boolean)
    const shotSceneRefs = [
      ...day.sceneRefs.filter((_, index) => shotSceneSelections[index] !== false),
      ...extraSceneRefs,
    ]
    const notesWithCompletion = shotCompletionNote.trim()
      ? {
          en: [day.notes?.en, shotCompletionNote.trim()].filter(Boolean).join(' — '),
          or: day.notes?.or ?? '',
          hi: day.notes?.hi ?? '',
        }
      : day.notes

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${sceneList.id}/record-day`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ day: { ...day, sceneRefs: shotSceneRefs, notes: notesWithCompletion } }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsRecordingShotDay(false)
        return
      }

      setShootSchedule(data)
      setMarkingShotDayNumber(null)
      setShotSceneSelections({})
      setShotCompletionNote('')
      setDayCompletionReportText('')
      setDayCompletionParseResult(null)
      setExtraSceneReportText('')
      setExtraSceneSelections({})
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsRecordingShotDay(false)
  }

  async function handlePrepareNextDaysClick() {
    setIsPreparingNextDays(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback: t.prepareNextDaysFeedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsPreparingNextDays(false)
        return
      }

      setShootSchedule(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsPreparingNextDays(false)
  }

  async function handleApproveScheduleClick() {
    setIsApprovingSchedule(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/approve`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsApprovingSchedule(false)
        return
      }

      setShootSchedule(data)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsApprovingSchedule(false)
  }

  async function handleSubmitScheduleFeedbackClick(overrideText) {
    const feedback = typeof overrideText === 'string' ? overrideText : scheduleFeedbackText
    setIsSubmittingScheduleFeedback(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsSubmittingScheduleFeedback(false)
        return
      }

      setShootSchedule(data)
      setShowScheduleFeedbackForm(false)
      setScheduleFeedbackText('')
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsSubmittingScheduleFeedback(false)
  }

  async function handleImportScreenplayClick() {
    if (!importScreenplayText.trim()) return

    setIsImportingScreenplay(true)
    setErrorMessage(null)
    setToastMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/import-screenplay-for-production`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: importScreenplayText, format: buildFormatObject() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsImportingScreenplay(false)
        return
      }

      setImportScreenplayText('')
      setShowNewProductionImport(false)
      await loadProject(data.conceptId)
      loadProjectList()
      setToastMessage(t.screenplayUploadedToast)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsImportingScreenplay(false)
  }

  async function handleReimportScreenplayClick() {
    if (!reimportScreenplayText.trim()) return

    setIsReimportingScreenplay(true)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/reimport-screenplay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pastedText: reimportScreenplayText, format: buildFormatObject() }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsReimportingScreenplay(false)
        return
      }

      setSceneList(data.sceneList)
      if (data.breakdown) setScriptBreakdown(data.breakdown)
      setReimportResult(data)
      setReimportScreenplayText('')
      setShowReimportForm(false)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsReimportingScreenplay(false)
  }

  async function handleReimportScreenplayFileSelected(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return

    setIsReimportingScreenplay(true)
    setErrorMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('format', JSON.stringify(buildFormatObject()))

      const response = await fetch(`${BACKEND_URL}/api/scene-lists/${sceneList.id}/reimport-screenplay/file`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsReimportingScreenplay(false)
        return
      }

      setSceneList(data.sceneList)
      if (data.breakdown) setScriptBreakdown(data.breakdown)
      setReimportResult(data)
      setShowReimportForm(false)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsReimportingScreenplay(false)
  }

  // Production Management → the Production Manager (or admin) brings a screenplay file into THIS project (any format the server can read)
  async function handleProductionScreenplayFile(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file || !conceptId) return

    setIsUploadingProductionScreenplay(true)
    setErrorMessage(null)
    setToastMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('format', JSON.stringify(buildFormatObject()))
      const response = await fetch(`${BACKEND_URL}/api/concepts/${conceptId}/production-screenplay`, { method: 'POST', body: formData })
      const { data, problem } = await readServerAnswer(response)
      if (!response.ok || !data) {
        setErrorMessage(data?.error || problem || t.genericError)
      } else {
        await loadProject(conceptId)
        loadProjectList()
        const added = data.changes?.addedScenes?.length ?? 0
        const removed = data.changes?.removedScenes?.length ?? 0
        setToastMessage(data.reimported ? `Screenplay replaced with the new file${added || removed ? ` — ${added} scene${added === 1 ? '' : 's'} added, ${removed} no longer there` : ''}.` : t.screenplayUploadedToast)
      }
    } catch {
      setErrorMessage('Could not reach the server — it may be waking up. Wait a minute and choose the file again.')
    }

    setIsUploadingProductionScreenplay(false)
  }

  async function handleImportScreenplayFileSelected(event) {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return

    setIsImportingScreenplayFile(true)
    setErrorMessage(null)
    setToastMessage(null)

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('format', JSON.stringify(buildFormatObject()))

      const response = await fetch(`${BACKEND_URL}/api/import-screenplay-for-production/file`, {
        method: 'POST',
        body: formData,
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setIsImportingScreenplayFile(false)
        return
      }

      setShowNewProductionImport(false)
      await loadProject(data.conceptId)
      loadProjectList()
      setToastMessage(t.screenplayUploadedToast)
    } catch {
      setErrorMessage(t.genericError)
    }

    setIsImportingScreenplayFile(false)
  }

  function handleDialogueLanguageChange(key, value) {
    setDialogueLanguageByKey((prev) => ({ ...prev, [key]: value }))
  }

  async function handleWriteSceneClick(episodeIndex, sceneIndex, dialogueLanguage) {
    const key = screenplayKey(episodeIndex, sceneIndex)
    setGeneratingScreenplayKey(key)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneListId: sceneList.id, episodeIndex, sceneIndex, dialogueLanguage }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setGeneratingScreenplayKey(null)
        return
      }

      setScreenplayScenesByKey((prev) => ({ ...prev, [key]: withSceneHistoryCounts(prev[key], data) }))
    } catch {
      setErrorMessage(t.genericError)
    }

    setGeneratingScreenplayKey(null)
  }

  function handleToggleScreenplayFeedback(key) {
    setScreenplayFeedbackFormKey((prev) => (prev === key ? null : key))
  }

  function handleScreenplayFeedbackTextChange(key, value) {
    setScreenplayFeedbackTextByKey((prev) => ({ ...prev, [key]: value }))
  }

  async function handleSubmitScreenplayFeedback(key, id) {
    setSubmittingScreenplayFeedbackKey(key)
    setErrorMessage(null)

    try {
      const response = await fetch(`${BACKEND_URL}/api/screenplay/scene/${id}/request-changes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedback: screenplayFeedbackTextByKey[key] || '' }),
      })
      const data = await response.json()

      if (!response.ok) {
        setErrorMessage(data.error || t.genericError)
        setSubmittingScreenplayFeedbackKey(null)
        return
      }

      setScreenplayScenesByKey((prev) => ({ ...prev, [key]: withSceneHistoryCounts(prev[key], data) }))
      setScreenplayFeedbackFormKey(null)
      setScreenplayFeedbackTextByKey((prev) => ({ ...prev, [key]: '' }))
    } catch {
      setErrorMessage(t.genericError)
    }

    setSubmittingScreenplayFeedbackKey(null)
  }

  const sidebarProjectLabel = projectTitle
    ? projectTitle
    : pitchDeck
      ? pitchDeck.title[language]
      : concept
        ? concept.slice(0, 40) + (concept.length > 40 ? '…' : '')
        : t.sidebarNewProject

  function projectHistoryLabel(item) {
    if (item.title) return item.title
    return item.conceptText.slice(0, 40) + (item.conceptText.length > 40 ? '…' : '')
  }

  // Movie's Story & Screenplay menu works as switches, like AI Movie's
  // (the user's request): one stage in the centre at a time. null = follow
  // the stage being worked on right now. Production keeps its own
  // scroll-to menu, unchanged.
  const [movieFocusedStage, setMovieFocusedStage] = useState(null)
  const MOVIE_STAGE_BY_ANCHOR = { 'stage-idea': 'idea', 'stage-synopsis': 'synopsis', 'stage-threeact': 'threeact', 'stage-scenelist': 'scenelist', 'stage-characters': 'characters', 'stage-bitsheet': 'bitsheet', 'stage-screenplay': 'screenplay' }

  function handleStageClick(anchorId) {
    setIsSidebarOpen(false)
    if (MOVIE_STAGE_BY_ANCHOR[anchorId] && activeAgent === 'story') {
      setMovieFocusedStage(MOVIE_STAGE_BY_ANCHOR[anchorId])
      if (anchorId === 'stage-idea' && !storylines?.length) setOpenChangesChatSignal((n) => n + 1)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      document.querySelector('.chat-viewport')?.scrollTo?.({ top: 0, behavior: 'smooth' })
      return
    }
    if (anchorId === 'stage-breakdown') setChatFocusStage('breakdown')
    if (anchorId === 'stage-schedule') setChatFocusStage('schedule')
    // Clicking "Idea" before anything's been generated yet pops the Changes
    // box open directly, instead of making the user find the pen icon —
    // it's the box you type your idea into.
    if (anchorId === 'stage-idea' && !storylines?.length) setOpenChangesChatSignal((n) => n + 1)
    document.getElementById(anchorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const stageIdea = pitchDeck ? 'done' : 'current'
  const stageSynopsis = pitchDeck?.status === 'approved' ? 'done' : pitchDeck ? 'current' : 'upcoming'
  // The five main stages: Idea, Story Synopsis, Three-act, Scene One-liners, Screenplay. Characters and Bit Sheet are OPTIONAL: they never block the way on
  // (the server makes the three-act without characters, and the beats for the scene list quietly when there is no Bit Sheet).
  const stageCharacters = characterSheet?.status === 'approved' ? 'done' : 'upcoming'
  const stageThreeAct = threeActStructure?.status === 'locked' ? 'done' : pitchDeck?.status === 'approved' ? 'current' : 'upcoming'
  const stageBitSheet = bitSheet?.status === 'approved' ? 'done' : 'upcoming'
  const stageSceneList = sceneList?.status === 'approved' ? 'done' : threeActStructure?.status === 'locked' ? 'current' : 'upcoming'
  const stageScreenplay = sceneList?.status === 'approved' ? 'current' : 'upcoming'
  // The Movie stage being worked on now -- where the screen opens, and
  // where it moves on to after each approval.
  const movieCurrentStage =
    !pitchDeck && !isGeneratingPitchDeck
      ? 'idea'
      : pitchDeck?.status !== 'approved'
        ? 'synopsis'
        : threeActStructure?.status !== 'locked'
          ? 'threeact'
          : sceneList?.status !== 'approved'
            ? 'scenelist'
            : 'screenplay'
  const shownMovieStage = movieFocusedStage ?? movieCurrentStage
  // Projects that aren't the step-by-step "story" kind keep showing every
  // stage, exactly as before.
  const movieShows = (stageKey) => (conceptId && projectType !== 'story') || shownMovieStage === stageKey
  // After an approval (or opening another project) the screen follows the
  // work again, the way the long column used to.
  useEffect(() => {
    setMovieFocusedStage(null)
  }, [movieCurrentStage, conceptId])
  // ---- Screenplay writer: where he stopped is saved on the server (any device), and the page reopens there ----
  const [writerResume, setWriterResume] = useState(undefined) // undefined: loading · null: nothing saved yet · object: { stage, groupIndex, sceneIndex, editMode }
  const [writerResumeApplied, setWriterResumeApplied] = useState(false)
  const writerProgressRef = useRef({})
  const saveWriterProgress = useCallback((patch) => {
    writerProgressRef.current = { ...writerProgressRef.current, ...patch }
    fetch(`${BACKEND_URL}/api/writer/progress`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(writerProgressRef.current), keepalive: true,
    }).catch(() => {})
  }, [])
  useEffect(() => {
    if (!isScreenplayWriter) return
    fetch(`${BACKEND_URL}/api/writer/progress`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => { writerProgressRef.current = data?.state ?? {}; setWriterResume(data?.state ?? null) })
      .catch(() => setWriterResume(null))
  }, [isScreenplayWriter])
  // once the project is open: go to the stage he was in (the screenplay when he was writing it)
  useEffect(() => {
    if (!isScreenplayWriter || writerResume === undefined || !conceptId || writerResumeApplied) return undefined
    const timer = setTimeout(() => {
      const target = writerResume?.stage ?? 'screenplay'
      if (target !== 'screenplay' || sceneList) setMovieFocusedStage(target)
      setWriterResumeApplied(true)
    }, 600)
    return () => clearTimeout(timer)
  }, [isScreenplayWriter, writerResume, conceptId, sceneList, writerResumeApplied])
  useEffect(() => {
    if (isScreenplayWriter && writerResumeApplied && shownMovieStage) saveWriterProgress({ stage: shownMovieStage })
  }, [isScreenplayWriter, writerResumeApplied, shownMovieStage, saveWriterProgress])
  // The draft remembers where you were (stage you focused, beat you were on), so Continue reopens exactly there.
  useEffect(() => {
    if (!currentDraft) return undefined
    const film = currentDraft.module === 'film'
    const stage = film ? movieFocusedStage : aiMovieFocusedStage
    const timer = setTimeout(() => {
      const body = stage
        ? { stage, context: { focused: true, ...(film ? {} : { beat: aiMovieScreenplayViewIndex }) } }
        : { context: { focused: false, ...(film ? {} : { beat: aiMovieScreenplayViewIndex }) } }
      fetch(`${BACKEND_URL}/api/drafts/${currentDraft.id}/resume`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {})
    }, 900)
    return () => clearTimeout(timer)
  }, [currentDraft, movieFocusedStage, aiMovieFocusedStage, aiMovieScreenplayViewIndex])
  const stageBreakdown =
    scriptBreakdown?.status === 'approved' ? 'done' : sceneList?.status === 'approved' ? 'current' : 'upcoming'
  const stageSchedule =
    shootSchedule?.status === 'approved' ? 'done' : scriptBreakdown?.status === 'approved' ? 'current' : 'upcoming'

  const isBarBusy =
    isLoading ||
    isSubmittingFeedback ||
    isSubmittingStructureFeedback ||
    isSubmittingBitSheetFeedback ||
    isSubmittingSceneListFeedback ||
    isSubmittingBreakdownFeedback ||
    isSubmittingScheduleFeedback ||
    isSubmittingCharacterSheetFeedback

  let barConfig
  if (activeAgent === 'production') {
    if (scriptBreakdown && scriptBreakdown.status !== 'approved') {
      barConfig = {
        stageKey: 'breakdown',
        value: reviseFeedback,
        onChange: setReviseFeedback,
        placeholder: t.reviseBreakdownPlaceholder,
        disabled: false,
        canSubmit: !isSubmittingBreakdownFeedback && reviseFeedback.trim().length > 0,
        onSubmit: () => {
          const text = reviseFeedback.trim()
          setReviseFeedback('')
          handleSubmitBreakdownFeedbackClick(text)
        },
      }
    } else if (shootSchedule && shootSchedule.status !== 'approved') {
      barConfig = {
        stageKey: 'schedule',
        value: reviseFeedback,
        onChange: setReviseFeedback,
        placeholder: t.reviseSchedulePlaceholder,
        disabled: false,
        canSubmit: !isSubmittingScheduleFeedback && reviseFeedback.trim().length > 0,
        onSubmit: () => {
          const text = reviseFeedback.trim()
          setReviseFeedback('')
          handleSubmitScheduleFeedbackClick(text)
        },
      }
    } else {
      barConfig = {
        stageKey: 'idle',
        value: '',
        onChange: () => {},
        placeholder: t.idlePlaceholder,
        disabled: true,
        canSubmit: false,
        onSubmit: () => {},
      }
    }
  } else if (!storylines?.length || projectType !== 'story') {
    barConfig = {
      stageKey: 'idea',
      value: concept,
      onChange: setConcept,
      placeholder: t.emptyGreeting,
      disabled: false,
      canSubmit: !isLoading && concept.trim().length > 0,
      onSubmit: handleGenerateClick,
    }
  } else if (pendingStoryline && !pitchDeck) {
    barConfig = {
      stageKey: 'awaiting-format',
      value: '',
      onChange: () => {},
      placeholder: t.awaitingFormatPlaceholder,
      disabled: true,
      canSubmit: false,
      onSubmit: () => {},
    }
  } else if (!pitchDeck) {
    // Also covers loading a project from History: pendingStoryline is transient UI-only
    // state that doesn't survive a reload, but if a pitch deck already exists we skip
    // straight past this "still picking a storyline" mode further down instead.
    barConfig = {
      stageKey: 'storylines',
      value: regenerateFeedback,
      onChange: setRegenerateFeedback,
      placeholder: t.regeneratePlaceholder,
      disabled: false,
      canSubmit: !isLoading,
      onSubmit: handleRegenerateStorylinesClick,
    }
  } else if (pitchDeck.status !== 'approved') {
    barConfig = {
      stageKey: 'pitch-deck',
      value: reviseFeedback,
      onChange: setReviseFeedback,
      placeholder: t.revisePitchDeckPlaceholder,
      disabled: false,
      canSubmit: !isSubmittingFeedback && reviseFeedback.trim().length > 0,
      onSubmit: () => {
        const text = reviseFeedback.trim()
        setReviseFeedback('')
        handleSubmitFeedbackClick(text)
      },
    }
  } else if (characterSheet && characterSheet.status !== 'approved') {
    barConfig = {
      stageKey: 'character-sheet',
      value: reviseFeedback,
      onChange: setReviseFeedback,
      placeholder: t.reviseCharacterSheetPlaceholder,
      disabled: false,
      canSubmit: !isSubmittingCharacterSheetFeedback && reviseFeedback.trim().length > 0,
      onSubmit: () => {
        const text = reviseFeedback.trim()
        setReviseFeedback('')
        handleSubmitCharacterSheetFeedbackClick(text)
      },
    }
  } else if (threeActStructure && threeActStructure.status !== 'locked') {
    barConfig = {
      stageKey: 'three-act',
      value: reviseFeedback,
      onChange: setReviseFeedback,
      placeholder: t.reviseThreeActPlaceholder,
      disabled: false,
      canSubmit: !isSubmittingStructureFeedback && reviseFeedback.trim().length > 0,
      onSubmit: () => {
        const text = reviseFeedback.trim()
        setReviseFeedback('')
        handleSubmitStructureFeedbackClick(text)
      },
    }
  } else if (bitSheet && bitSheet.status !== 'approved') {
    barConfig = {
      stageKey: 'bit-sheet',
      value: reviseFeedback,
      onChange: setReviseFeedback,
      placeholder: t.reviseBitSheetPlaceholder,
      disabled: false,
      canSubmit: !isSubmittingBitSheetFeedback && reviseFeedback.trim().length > 0,
      onSubmit: () => {
        const text = reviseFeedback.trim()
        setReviseFeedback('')
        handleSubmitBitSheetFeedbackClick(text)
      },
    }
  } else if (sceneList && sceneList.status !== 'approved') {
    barConfig = {
      stageKey: 'scene-list',
      value: reviseFeedback,
      onChange: setReviseFeedback,
      placeholder: t.reviseSceneListPlaceholder,
      disabled: false,
      canSubmit: !isSubmittingSceneListFeedback && reviseFeedback.trim().length > 0,
      onSubmit: () => {
        const text = reviseFeedback.trim()
        setReviseFeedback('')
        handleSubmitSceneListFeedbackClick(text)
      },
    }
  } else {
    barConfig = {
      stageKey: 'idle',
      value: '',
      onChange: () => {},
      placeholder: t.idlePlaceholder,
      disabled: true,
      canSubmit: false,
      onSubmit: () => {},
    }
  }

  // The conversational agent chat should stay available for ongoing
  // changes even after a stage is approved — it's not just a "revise before
  // approving" tool, so its own stage is picked independently of barConfig
  // (which goes 'idle' the moment everything's approved and would
  // otherwise make the whole chat vanish). Prefers 'schedule' once one
  // exists since that's the most advanced stage reached.
  const agentChatStageKey =
    chatFocusStage === 'breakdown' && scriptBreakdown
      ? 'breakdown'
      : chatFocusStage === 'schedule' && shootSchedule
        ? 'schedule'
        : shootSchedule
          ? 'schedule'
          : scriptBreakdown
            ? 'breakdown'
            : null

  if (currentUser === undefined) {
    return <div className="app-shell" />
  }

  if (currentUser === null) {
    return (
      <div className="login-screen">
        <form className="login-form" onSubmit={handleLoginSubmit}>
          <h1>{t.loginWelcomeHeading}</h1>
          <input
            type="text"
            placeholder={t.usernameLabel}
            value={loginUsername}
            onChange={(e) => setLoginUsername(e.target.value)}
            autoFocus
          />
          <input
            type="password"
            placeholder={t.passwordLabel}
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
          />
          {loginError && <p className="feedback-note">{loginError}</p>}
          <button
            type="submit"
            className="choose-button"
            disabled={isLoggingIn || !loginUsername.trim() || !loginPassword}
          >
            {isLoggingIn ? t.loggingInLabel : t.loginButton}
          </button>
        </form>
      </div>
    )
  }

  // A "designer" login sees only its own design tasks: nothing else in the app.
  if (currentUser.role === 'designer') {
    return <DesignerWorkspace currentUser={currentUser} backendUrl={BACKEND_URL} onLogout={handleLogoutClick} />
  }

  if (appMode === null && !isProductionOnly && !isScreenplayWriter) {
    // Picking a mode is a little cinematic moment: the chosen card glows and
    // glides to the centre, the other fades, the AI background warps toward
    // the viewer, then the chosen part of the app fades in.
    const chooseMode = (mode) => {
      if (modeChoice) return
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const open = () => (mode === 'ai' ? handleChooseAiMovieMode() : mode === 'money' ? setAppMode('money') : mode === 'settings' ? setAppMode('settings') : setAppMode('movie'))
      if (reduceMotion) {
        open()
        return
      }
      setModeChoice(mode)
      window.dispatchEvent(new CustomEvent(AI_WARP_EVENT))
      setTimeout(() => {
        open()
        setModeChoice(null)
      }, 1500)
    }
    const modes = [
      { key: 'movie', icon: '🎬', label: t.appModeMovieOption, hint: t.appModeMovieHint },
      { key: 'ai', icon: '✨', label: t.appModeAiMovieOption, hint: t.appModeAiMovieHint },
      ...(currentUser.role === 'admin' ? [{ key: 'money', icon: '💰', label: t.appModeMoneyOption, hint: t.appModeMoneyHint }, { key: 'settings', icon: '⚙️', label: t.appModeSettingsOption, hint: t.appModeSettingsHint }] : []),
    ]
    return (
      <div className={`mode-stage${modeChoice ? ` is-choosing is-choosing-${modeChoice}` : ''}`}>
        <h1 className="mode-stage-title">{t.appModeQuestion}</h1>
        <div className="mode-stage-cards">
          {modes.map((mode) => (
            <button
              key={mode.key}
              type="button"
              className={`mode-card mode-card-${mode.key}${modeChoice === mode.key ? ' is-chosen' : ''}${modeChoice && modeChoice !== mode.key ? ' is-dismissed' : ''}`}
              onClick={() => chooseMode(mode.key)}
              disabled={Boolean(modeChoice)}
            >
              <span className="mode-card-icon" aria-hidden="true">{mode.icon}</span>
              <span className="mode-card-label">{mode.label}</span>
              <span className="mode-card-hint">{mode.hint}</span>
            </button>
          ))}
        </div>
        <AduWorkBar currentUser={currentUser} t={t} appMode="picker" onOpenAdu={(w) => { if (w.module === 'film') setAppMode('movie'); else handleChooseAiMovieMode(); setTimeout(() => setAduOpenNonce((v) => v + 1), 800) }} />
      </div>
    )
  }

  if (appMode === 'settings' && currentUser.role === 'admin') {
    return <AiSettings backendUrl={BACKEND_URL} onBack={() => setAppMode(null)} />
  }

  if (appMode === 'money' && currentUser.role === 'admin') {
    return <MoneyMeter backendUrl={BACKEND_URL} onBack={() => setAppMode(null)} />
  }

  if (appMode === 'ai') {
    // AI Movie's own UI chrome (button labels, headings) is English/Hindi
    // only, never Odia -- shadow the general en/or `t` with a fixed English
    // one here so it can't leak Odia in from the Movie-side language
    // dropdown (whose choice is a separate, persistent state that survives
    // switching into AI Movie mode). Content itself already uses its own
    // separate `aiMovieLanguage` (en/hi) toggle, untouched by this.
    const t = LABELS.en
    return (
      <div className="app-shell">
        {/* Adu works in AI Movie mode too ("activate adu" in any writing box). Opening a Film project from his panel is Film-side only. */}
        {/* its idea box has a mic button, which needs the dictation provider the Film-mode screen wraps everything in */}
        <DictationContext.Provider value={{ t, dictationLanguage, onDictationLanguageChange: handleDictationLanguageChange }}>
          <AduWorkBar currentUser={currentUser} t={t} appMode={appMode} onOpenAdu={() => setAduOpenNonce((v) => v + 1)} onOpenProject={(w) => continueDraft({ module: w.module, projectRef: w.projectRef, resumeContext: {}, currentStage: null })} />
          <FloatingAgentWidget currentUser={currentUser} t={t} onRunCompleted={() => loadProjectList()} draftCtx={aduDraftCtx} />
        </DictationContext.Provider>
      {draftDashboard && <ErrorBoundary inline onClose={() => setDraftDashboard(null)}><Suspense fallback={null}><DraftDashboard module={draftDashboard.module} projectRef={draftDashboard.projectRef} backendUrl={BACKEND_URL} onContinue={continueDraft} onClose={() => setDraftDashboard(null)} onOpenDirect={openProjectDirect} onReviewRequest={(d) => { setDraftDashboard(null); if (!currentDraft && d.id) setAduReviewDraft({ id: d.id, module: d.module, projectRef: d.projectRef, title: 'Draft' }); setAduRequestId(d.openRequest?.id ?? null); setTimeout(() => setAduRequestId(null), 1500) }} /></Suspense></ErrorBoundary>}
        <div className="mobile-topbar">
          <button className="mobile-menu-button" onClick={() => setIsSidebarOpen(true)} aria-label={t.openMenuLabel}>
            ☰
          </button>
          <span className="mobile-topbar-title">{t.heading}</span>
        </div>

        {isSidebarOpen && <div className="sidebar-overlay" onClick={() => setIsSidebarOpen(false)} />}

        <aside className={`sidebar ${isSidebarOpen ? 'sidebar-open' : ''}`}>
          <div className="sidebar-header">
            <span className="sidebar-home-button">
              <span className="sidebar-logo">{ICONS.clapperboard}</span>
              <span className="sidebar-title">{t.heading}</span>
            </span>
            <button className="sidebar-close-button" onClick={() => setIsSidebarOpen(false)} aria-label={t.closeMenuLabel}>
              ✕
            </button>
          </div>

          <div className="current-user-row">
            <span className="current-user-name">{currentUser.name}</span>
            <button className="logout-button" onClick={handleLogoutClick}>{t.logoutButton}</button>
          </div>

          <div className="manage-users-panel">
            <button className="import-export-button">{t.manageUsersButton}</button>
          </div>

          <button className="new-idea-button" onClick={handleAiMovieNewIdeaClick}>
            <span className="new-idea-icon">{ICONS.lightbulb}</span>
            {t.newIdeaButton}
          </button>

          <div className="import-export-row">
            <button className="import-export-button" onClick={() => aiMovieImportFileInputRef.current?.click()}>
              <span className="import-export-icon">{ICONS.upload}</span>
              {t.importButtonLabel}
            </button>
            <button
              className="import-export-button"
              onClick={handleAiMovieExportClick}
              disabled={!aiMovieProjectId || isExportingAiMovieProject}
            >
              <span className="import-export-icon">{ICONS.download}</span>
              {t.exportButtonLabel}
            </button>
          </div>
          <input
            type="file"
            accept="application/json"
            ref={aiMovieImportFileInputRef}
            onChange={handleAiMovieImportFileSelected}
            style={{ display: 'none' }}
          />

          <div className="sidebar-lang-toggle">
            <select
              className="lang-select"
              value={aiMovieLanguage}
              onChange={(e) => setAiMovieLanguage(e.target.value)}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>

          <div className="sidebar-section">
            <h4 className="sidebar-section-title">{t.agentsSectionTitle}</h4>
            <div className="agent-list">
              <button
                className={aiMovieView === 'allProjects' ? 'agent-header active' : 'agent-header'}
                onClick={handleAiMovieAllProjectsClick}
              >
                <span className="agent-expand-icon">▸</span>
                {t.masterProjectListLabel}
              </button>
              {/* 1. Story & Screenplay: the Auto Storyteller, the story stages, the screenplay, the Cinematic Director, language */}
              <button className="agent-header active">
                <span className="agent-expand-icon expanded">▸</span>
                {t.storyAgentLabel}
              </button>
              {aiMovieProjectId && !aiMovieScreenplayOnly && (
                <button
                  className={aiMovieView === 'storyBible' ? 'agent-header agent-sub active' : 'agent-header agent-sub'}
                  onClick={() => { setAiMovieView((prev) => (prev === 'storyBible' ? 'editor' : 'storyBible')); setIsSidebarOpen(false) }}
                >
                  {AI_MOVIE_STUDIO_VIEWS.storyBible.title}
                </button>
              )}
              {aiMovieBackfillResult?.story && (
                <div className="stage-progress agent-substages">
                  {AI_MOVIE_STAGE_ORDER.map((stageKey) => {
                    const entry = aiMovieStageStatus[stageKey]
                    const current = getAiMovieCurrentStage(aiMovieStageStatus)
                    const dotStatus = entry?.status === 'approved' ? 'done' : current?.key === stageKey ? 'current' : 'upcoming'
                    const label =
                      stageKey === 'story' ? t.aiMovieStageLabelStory :
                      stageKey === 'synopsis' ? t.aiMovieStageLabelSynopsis :
                      stageKey === 'characterArc' ? t.aiMovieStageLabelCharacterArc :
                      stageKey === 'threeAct' ? t.aiMovieStageLabelThreeAct :
                      stageKey === 'plot' ? t.aiMovieStageLabelPlot :
                      t.aiMovieStageLabelScreenplay
                    return (
                      <button
                        key={stageKey}
                        className={`stage-progress-item stage-${dotStatus}${aiMovieView === 'editor' && shownAiMovieStage() === stageKey ? ' is-shown' : ''}`}
                        onClick={() => handleAiMovieStageClick(stageKey)}
                        aria-current={aiMovieView === 'editor' && shownAiMovieStage() === stageKey ? 'page' : undefined}
                        title={aiMovieStageApprovals[stageKey]?.label ?? (entry?.inferred ? 'Treated as approved because this is an older project; the approval was never formally recorded.' : undefined)}
                      >
                        <span className="stage-progress-dot" />
                        {label}
                      </button>
                    )
                  })}
                </div>
              )}
              {/* 2-7. The production workspaces, in the order the film is made. The old Dossier / Shot division / Storyboard / Image generation / Audio / Video / Assemble screens live inside them. */}
              {aiMovieProjectId && Object.entries(PRODUCTION_WORKSPACES).filter(([key]) => key !== 'blueprint').map(([key, info]) => (
                <button
                  key={key}
                  className={productionView === key ? 'agent-header active' : 'agent-header'}
                  onClick={() => { setAiMovieView((prev) => (prev === key ? 'editor' : key)); setIsSidebarOpen(false) }}
                >
                  <span className="agent-expand-icon">▸</span>
                  {info.title}
                </button>
              ))}
              {aiMovieProjectId && (
                <button
                  className={aiMovieView === 'reference' ? 'agent-header agent-utility active' : 'agent-header agent-utility'}
                  onClick={handleAiMovieReferenceViewClick}
                >
                  <span className="agent-expand-icon">▸</span>
                  {t.aiMovieReferenceHeading}
                </button>
              )}
            </div>
          </div>

          <div className="sidebar-section">
            <h4 className="sidebar-section-title">{t.sidebarHistoryLabel}</h4>
            <p className="sidebar-section-note">{t.sidebarHistoryNote}</p>
            <div className="sidebar-history-item">{t.sidebarNewProject}</div>
          </div>
        </aside>

        <main className="chat-viewport">
          {aiMovieView === 'allProjects' && (
            <div className="concept-page" id="stage-master-list">
              <h2>{t.masterProjectListLabel}</h2>
              {isLoadingAiMovieProjects && <p className="sidebar-section-note">{t.loadingLabel}</p>}
              {!isLoadingAiMovieProjects && aiMovieProjectList.length === 0 && (
                <p className="sidebar-section-note">{t.sidebarHistoryNote}</p>
              )}
              <button
                type="button"
                className="choose-button ai-movie-generate-from-reference-button"
                onClick={handleSeedAkhadaProjectClick}
                disabled={isSeedingAkhadaProject}
              >
                {isSeedingAkhadaProject ? t.aiMovieSeedingAkhadaLabel : t.aiMovieSeedAkhadaButton}
              </button>
              <button
                type="button"
                className="choose-button ai-movie-generate-from-reference-button"
                onClick={handleSeedDossierTestProjectClick}
                disabled={isSeedingDossierTestProject}
              >
                {isSeedingDossierTestProject ? 'Creating test project…' : 'Test project: Idea of an Idea (to try the Production Dossier)'}
              </button>
              <div className="master-list-grid">
                {aiMovieProjectList.map((project) => (
                  <div key={project.id} className="master-list-card">
                    <button className="master-list-card-open" onClick={() => openProjectEntry('ai_movie', project.id)}>
                      <strong>{project.title || project.pastedText?.slice(0, 40)}</strong>
                      <span className="breakdown-item-meta">{project.detectedStage}</span>
                    </button>
                    <div className="master-list-card-actions">
                      {currentUser?.role === 'admin' && <button className="sidebar-history-icon-button" onClick={() => openDraftsScreen('ai_movie', project.id)} title="Drafts of this project">📂</button>}
                      <button
                        className="sidebar-history-icon-button"
                        onClick={() => handleDeleteAiMovieProjectClick(project)}
                        title={t.aiMovieDeleteProjectButton}
                      >
                        {ICONS.trash}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {aiMovieView === 'editor' && (
          <div className="concept-page empty-state ai-movie-editor">
            {aiMovieProjectId && <AutoProductionStatus backendUrl={BACKEND_URL} projectId={aiMovieProjectId} onOpenStoryboard={() => setAiMovieView('storyboardDesigner')} />}
            {aiMovieScreenplayOnly && (
              <div className="format-picker">
                <h4 className="format-picker-title">{aiMovieProjectTitle || 'Final screenplay'} — final screenplay (locked)</h4>
                <p className="sidebar-section-note">This screenplay is used exactly as it is. No story is rebuilt and nothing is rewritten. Go to the Storyboard Designer and press “Create shot division from screenplay”.</p>
                <button type="button" className="choose-button" onClick={() => setAiMovieView('storyboardDesigner')}>Open the Storyboard Designer</button>
                <textarea className="skip-ahead-textarea" value={aiMovieAnalyzeInput} readOnly />
              </div>
            )}
            {!aiMovieScreenplayOnly && !aiMovieBackfillResult?.story && (
            <div className="format-picker">
              <p className="sidebar-section-note">{t.aiMovieAnalyzeIntro}</p>
              <ScreenplayImportButton backendUrl={BACKEND_URL} onText={handleImportedScreenplay} disabled={isAnalyzingAiMovie || isBackfillingAiMovie} />
              <textarea
                className="skip-ahead-textarea"
                value={aiMovieAnalyzeInput}
                onChange={(e) => setAiMovieAnalyzeInput(e.target.value)}
                placeholder={t.aiMovieAnalyzePlaceholder}
              />
              <button
                type="button"
                className="choose-button"
                onClick={handleAnalyzeAiMovieClick}
                disabled={isAnalyzingAiMovie || !aiMovieAnalyzeInput.trim()}
              >
                {isAnalyzingAiMovie ? t.aiMovieAnalyzingLabel : t.aiMovieAnalyzeButton}
              </button>

              {aiMovieAnalyzeError && <p className="feedback-note">{aiMovieAnalyzeError}</p>}
              {aiMovieProjectId && (
                <AiMovieMaintenance
                  projectId={aiMovieProjectId}
                  backendUrl={BACKEND_URL}
                  maintenance={aiMovieMaintenance}
                  onProject={(data) => {
                    setAiMovieMaintenance(data.maintenance ?? null)
                    setAiMovieBackfillResult((prev) => ({ ...(prev ?? {}), ...(data.backfill ?? {}) }))
                  }}
                />
              )}

              {aiMovieAnalyzeStage && (
                <div className="ai-bubble">
                  <p>
                    {aiMovieAnalyzeStage === 'concept' && t.aiMovieStageResultConcept}
                    {aiMovieAnalyzeStage === 'story' && t.aiMovieStageResultStory}
                    {aiMovieAnalyzeStage === 'synopsis' && t.aiMovieStageResultSynopsis}
                    {aiMovieAnalyzeStage === 'bitsheet' && t.aiMovieStageResultBitsheet}
                    {aiMovieAnalyzeStage === 'screenplay' && t.aiMovieStageResultScreenplay}
                    {aiMovieAnalyzeStage === 'other' && t.aiMovieStageResultOther}
                  </p>
                  <button
                    type="button"
                    className="choose-button"
                    onClick={handleAiMovieProceedClick}
                    disabled={isBackfillingAiMovie}
                  >
                    {isBackfillingAiMovie ? t.aiMovieBackfillingLabel : t.aiMovieProceedButton}
                  </button>
                </div>
              )}

              {aiMovieBackfillError && <p className="feedback-note">{aiMovieBackfillError}</p>}
              {aiMovieBackfillNote && <p className="sidebar-section-note">{aiMovieBackfillNote}</p>}
            </div>
            )}

              {aiMovieBackfillResult && (
                <div className="concept-result">
                  {shownAiMovieStage() !== 'story' ? null : aiMovieBackfillResult.story && (() => {
                    const collapsed = isAiMovieStageCollapsed('story', true)
                    return (
                      <div className="three-act-structure" id="ai-movie-stage-story">
                        <button
                          type="button"
                          className="collapsible-stage-header"
                          onClick={() => toggleAiMovieStageExpanded('story', collapsed)}
                        >
                          <h3>{t.aiMovieStoryLayerHeading}</h3>
                          <span className="approved-badge">{t.approvedBadge}</span>
                          <span className="collapsible-caret">{collapsed ? '▸' : '▾'}</span>
                        </button>
                        {!collapsed && (
                          <>
                            <h4>{aiMovieBackfillResult.story.title[aiMovieLanguage]}</h4>
                            <p>{aiMovieBackfillResult.story.summary[aiMovieLanguage]}</p>
                          </>
                        )}
                      </div>
                    )
                  })()}

                  {aiMovieProjectTitle === 'Akhada' && !aiMovieStageStatus?.plot && (
                    <button
                      type="button"
                      className="choose-button ai-movie-generate-from-reference-button"
                      onClick={handleFillAkhadaStagesClick}
                      disabled={isFillingAkhadaStages}
                    >
                      {isFillingAkhadaStages ? t.aiMovieFillingAkhadaStagesLabel : t.aiMovieFillAkhadaStagesButton}
                    </button>
                  )}

                  {aiMovieProjectTitle === 'Akhada' && aiMovieStageStatus?.plot && shownAiMovieStage() === 'plot' && (
                    <>
                      <button
                        type="button"
                        className="choose-button ai-movie-generate-from-reference-button"
                        onClick={handleFillAkhadaBeatDurationsClick}
                        disabled={isFillingAkhadaBeatDurations}
                      >
                        {isFillingAkhadaBeatDurations ? t.aiMovieFillingBeatDurationsLabel : t.aiMovieFillBeatDurationsButton}
                      </button>
                      {aiMovieFillBeatDurationsNote && <p className="sidebar-section-note">{aiMovieFillBeatDurationsNote}</p>}
                    </>
                  )}

                  {(() => {
                    const current = getAiMovieCurrentStage(aiMovieStageStatus)
                    return AI_MOVIE_FORWARD_STAGES.filter((k) => k !== 'screenplay').map((stageKey) => {
                      const stageStatusEntry = aiMovieStageStatus[stageKey]
                      const content = aiMovieBackfillResult[stageKey]
                      const isCurrent = current?.key === stageKey
                      const isApproved = stageStatusEntry?.status === 'approved'
                      const stageLabel =
                        stageKey === 'synopsis' ? t.aiMovieStageLabelSynopsis :
                        stageKey === 'characterArc' ? t.aiMovieStageLabelCharacterArc :
                        stageKey === 'threeAct' ? t.aiMovieStageLabelThreeAct :
                        t.aiMovieStageLabelPlot

                      // Not reached yet — don't reveal it before its turn.
                      if (!isCurrent && !stageStatusEntry) return null
                      // Only the stage picked in the left menu is on screen.
                      if (shownAiMovieStage() !== stageKey) return null

                      const collapsed = isAiMovieStageCollapsed(stageKey, isApproved)

                      return (
                        <div key={stageKey} className="three-act-structure" id={`ai-movie-stage-${stageKey}`}>
                          <button
                            type="button"
                            className="collapsible-stage-header"
                            onClick={() => toggleAiMovieStageExpanded(stageKey, collapsed)}
                          >
                            <h3>{stageLabel}</h3>
                            {isApproved && <span className="approved-badge" title={aiMovieStageApprovals[stageKey]?.label}>{t.approvedBadge}</span>}{isApproved && aiMovieStageApprovals[stageKey]?.label && <span className="dossier-fine-print" style={{ marginLeft: 8 }}>{aiMovieStageApprovals[stageKey].label}</span>}
                            <span className="collapsible-caret">{collapsed ? '▸' : '▾'}</span>
                          </button>

                          {!collapsed && (
                            <>
                              {!content && isCurrent && current.mode === 'generate' && (
                                <button
                                  type="button"
                                  className="choose-button"
                                  onClick={() => handleGenerateAiMovieStageClick(stageKey)}
                                  disabled={isGeneratingAiMovieStage}
                                >
                                  {isGeneratingAiMovieStage ? t.aiMovieGeneratingStageLabel : t.aiMovieGenerateStageButton(stageLabel)}
                                </button>
                              )}

                              {content && stageKey === 'synopsis' && (
                                <>
                                  <p><em>{content.logline[aiMovieLanguage]}</em></p>
                                  <p>{content.premise[aiMovieLanguage]}</p>
                                  <p>{content.toneGenre[aiMovieLanguage]}</p>
                                  <p>{content.targetAudience[aiMovieLanguage]}</p>
                                </>
                              )}

                              {content && stageKey === 'threeAct' && content.map((act, index) => (
                                <div key={index} className="bit-row">
                                  <p className="bit-heading">{act.actName[aiMovieLanguage]}</p>
                                  <p>{act.description[aiMovieLanguage]}</p>
                                  <p><em>{t.aiMovieThreeActTurningPointLabel}:</em> {act.turningPoint[aiMovieLanguage]}</p>
                                </div>
                              ))}

                              {content && stageKey === 'plot' && content.map((beat, index) => (
                                <div key={index} className="bit-row">
                                  <p className="bit-heading">{beat.title[aiMovieLanguage]}</p>
                                  <p className="ai-movie-scene-duration">
                                    {t.aiMovieSceneDurationLabel(
                                      effectiveAiMovieBeatMinutes(beat, aiMovieBackfillResult?.screenplayBeats?.[index])
                                    )}
                                  </p>
                                  <p>{beat.description[aiMovieLanguage]}</p>
                                </div>
                              ))}

                              {content && stageKey === 'characterArc' && content.map((character, index) => (
                                <div key={index} className="character-card">
                                  <h4>{character.name}</h4>
                                  <p>{t.wantLabel}: {character.want[aiMovieLanguage]}</p>
                                  <p>{t.needLabel}: {character.need[aiMovieLanguage]}</p>
                                  <p>{t.arcLabel}: {character.arc[aiMovieLanguage]}</p>
                                </div>
                              ))}

                              {content && <StageJudgeNote judge={stageStatusEntry?.judge} />}

                              {content && stageStatusEntry?.feedback && (
                                <p className="feedback-note">
                                  <strong>{t.changesRequestedBadge}</strong> "{stageStatusEntry.feedback}"
                                </p>
                              )}

                              {content && (
                                <div className="approval-section">
                                  {isApproved ? (
                                    <span className="approved-badge">{t.approvedBadge}</span>
                                  ) : (
                                    <>
                                      <div className="approval-buttons">
                                        <button
                                          className="approve-button"
                                          onClick={() => handleApproveAiMovieStageClick(stageKey)}
                                          disabled={isApprovingAiMovieStage}
                                        >
                                          {t.approveButton}
                                        </button>
                                        <button
                                          className="cancel-button"
                                          onClick={() => setShowAiMovieStageFeedbackForm(!showAiMovieStageFeedbackForm)}
                                        >
                                          {t.requestChangesButton}
                                        </button>
                                      </div>

                                      {showAiMovieStageFeedbackForm && (
                                        <div className="feedback-form">
                                          <textarea
                                            className="feedback-textarea"
                                            value={aiMovieStageFeedbackText}
                                            onChange={(e) => setAiMovieStageFeedbackText(e.target.value)}
                                            placeholder={t.feedbackPlaceholder}
                                          />
                                          <button
                                            className="choose-button"
                                            onClick={() => handleSubmitAiMovieStageFeedbackClick(stageKey)}
                                            disabled={isGeneratingAiMovieStage || !aiMovieStageFeedbackText.trim()}
                                          >
                                            {isGeneratingAiMovieStage ? t.submittingFeedback : t.submitFeedback}
                                          </button>
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )
                    })
                  })()}

                  {/* A stage picked in the menu that isn't open yet. */}
                  {(() => {
                    const shown = shownAiMovieStage()
                    const current = getAiMovieCurrentStage(aiMovieStageStatus)
                    const reached =
                      shown === 'story'
                        ? Boolean(aiMovieBackfillResult.story)
                        : shown === 'screenplay'
                          ? aiMovieStageStatus?.plot?.status === 'approved'
                          : Boolean(aiMovieStageStatus[shown]) || current?.key === shown
                    return reached ? null : <p className="sidebar-section-note ai-movie-stage-locked-note">{t.aiMovieStageNotOpenYetNote}</p>
                  })()}

                  {shownAiMovieStage() === 'screenplay' && aiMovieStageStatus?.plot?.status === 'approved' && (() => {
                    const screenplayBeats = aiMovieBackfillResult.screenplayBeats ?? []
                    const beatsPlot = aiMovieBackfillResult.plot ?? []
                    const screenplayApproved = aiMovieStageStatus?.screenplay?.status === 'approved'
                    const collapsed = isAiMovieStageCollapsed('screenplay', screenplayApproved)
                    const viewIndex = Math.min(aiMovieScreenplayViewIndex, Math.max(screenplayBeats.length - 1, 0))
                    // the screenplay is shown like a normal film's: ACT 1 / ACT 2 / INTERVAL / ACT 3, every scene in one running sequence (the beats are only the AI's writing groups)
                    const actsView = buildActs(screenplayBeats, effectiveAiMovieSceneMinutes, aiMovieBackfillResult.intervalAfterBeat)
                    const groupInfo = groupLabel(actsView, viewIndex)
                    const beat = screenplayBeats[viewIndex]
                    const beatMeta = beatsPlot[viewIndex]
                    // Real scripts number every scene in one running sequence
                    // across the whole film -- this beat's first scene
                    // continues from however many scenes all earlier beats hold.
                    const sceneNumberOffset = screenplayBeats
                      .slice(0, viewIndex)
                      .reduce((count, b) => count + (Array.isArray(b.scenes) ? b.scenes.length : 0), 0)

                    return (
                      <div className="three-act-structure" id="ai-movie-stage-screenplay">
                        <button
                          type="button"
                          className="collapsible-stage-header"
                          onClick={() => toggleAiMovieStageExpanded('screenplay', collapsed)}
                        >
                          <h3>{t.aiMovieStageLabelScreenplay}</h3>
                          {screenplayApproved && <span className="approved-badge" title={aiMovieStageApprovals.screenplay?.label}>{t.approvedBadge}</span>}{screenplayApproved && aiMovieStageApprovals.screenplay?.label && <span className="dossier-fine-print" style={{ marginLeft: 8 }}>{aiMovieStageApprovals.screenplay.label}</span>}
                          <span className="collapsible-caret">{collapsed ? '▸' : '▾'}</span>
                        </button>

                        {!collapsed && (
                          <>
                            {aiMovieProjectId && screenplayBeats.length > 0 && (
                              <p className="script-doctor-open">
                                <button type="button" className="choose-button" onClick={() => setShowScriptDoctor(true)}>🩺 Script Doctor — upload a report or analyse the screenplay, then make the changes</button>
                              </p>
                            )}
                            {showScreenplayDoctor && (
                              <ScreenplayDoctorPanel backendUrl={BACKEND_URL} projectId={aiMovieProjectId} language={aiMovieLanguage} onClose={() => setShowScreenplayDoctor(false)}
                                onOpenScriptDoctor={() => { setShowScreenplayDoctor(false); setShowScriptDoctor(true) }} />
                            )}
                            {showDialogueDoctor && (
                              <DialogueDoctorPanel backendUrl={BACKEND_URL} projectId={aiMovieProjectId} language={aiMovieLanguage} onClose={() => setShowDialogueDoctor(false)}
                                onOpenScriptDoctor={() => { setShowDialogueDoctor(false); setShowScriptDoctor(true) }} />
                            )}
                            {showScriptDoctor && (
                              <ScriptDoctorPanel backendUrl={BACKEND_URL} projectId={aiMovieProjectId} draft={currentDraft ? { id: currentDraft.id, title: currentDraft.label ?? currentDraft.title ?? null, draftNumber: currentDraft.draftNumber } : null} language={aiMovieLanguage}
                                onClose={() => setShowScriptDoctor(false)} onChanged={() => refreshAiMovieScreenplayNow(aiMovieProjectId)}
                                onSendToChat={(text) => { setAduPending(text); setAduTalkNonce((n) => n + 1) }}
                                onOpenRevision={(id) => { setAduRequestId(id); setShowScriptDoctor(false) }}
                                onOpenDialogueDoctor={() => { setShowScriptDoctor(false); setShowDialogueDoctor(true) }} onOpenScreenplayDoctor={() => { setShowScriptDoctor(false); setShowScreenplayDoctor(true) }} />
                            )}
                            {!screenplayApproved && (
                              <AiMovieWriteAll backendUrl={BACKEND_URL} projectId={aiMovieProjectId} language={aiMovieLanguage} onChanged={refreshAiMovieScreenplayNow} allWritten={screenplayBeats.length > 0 && screenplayBeats.every((b) => Array.isArray(b.scenes) && b.scenes.length > 0)} autoApprovedCount={screenplayBeats.filter((b) => b.autoApproved).length} unfinished={screenplayBeats.filter((b) => !(Array.isArray(b.scenes) && b.scenes.length > 0)).length} />
                            )}

                            {screenplayBeats.length === 0 && (
                              <button
                                type="button"
                                className="choose-button"
                                onClick={handleGenerateAiMovieScreenplayClick}
                                disabled={isGeneratingAiMovieScreenplayBeat}
                              >
                                {isGeneratingAiMovieScreenplayBeat ? t.aiMovieScreenplayStartingLabel : t.aiMovieScreenplayGenerateButton}
                              </button>
                            )}

                            {screenplayApproved && (
                              <p className="sidebar-section-note">{t.aiMovieScreenplayAllApprovedNote}</p>
                            )}

                            {/* Whole-film, industry-format screenplay PDF, in whichever
                                language is currently being read. Shown as soon as any beat
                                has scenes -- it's a working draft, not only a final export. */}
                            {(() => {
                              const writtenBeatCount = screenplayBeats.filter((b) => Array.isArray(b.scenes) && b.scenes.length > 0).length
                              if (writtenBeatCount === 0) return null
                              const check = aiMovieBackfillResult.scriptCheck
                              const isRunning = check?.status === 'running'
                              const total = check?.beatIndexes?.length ?? 0
                              const report = Array.isArray(check?.report) ? check.report : []
                              const fixCount = report.reduce((n, r) => n + (r.fixes?.length ?? 0), 0)
                              const failed = report.filter((r) => r.error).length
                              return (
                                <div className={`script-check${isRunning ? ' is-running' : ''}`}>
                                  <div className="script-check-row">
                                    <button
                                      type="button"
                                      className="choose-button"
                                      onClick={() => handleStartAiMovieScriptCheckClick(writtenBeatCount)}
                                      disabled={isRunning}
                                    >
                                      {isRunning ? t.aiMovieScriptCheckRunningLabel(check.done, total) : t.aiMovieScriptCheckButton}
                                    </button>
                                    {!isRunning && check?.status === 'done' && (
                                      <button type="button" className="cancel-button" onClick={() => setShowAiMovieScriptCheckReport((v) => !v)}>
                                        {showAiMovieScriptCheckReport ? t.aiMovieScriptCheckHideReport : t.aiMovieScriptCheckShowReport(fixCount, report.length)}
                                      </button>
                                    )}
                                  </div>
                                  {isRunning && (
                                    <div className="script-check-progress" aria-hidden="true">
                                      <span style={{ width: `${total ? Math.round((check.done / total) * 100) : 0}%` }} />
                                    </div>
                                  )}
                                  <p className="script-check-note">
                                    {isRunning ? t.aiMovieScriptCheckRunningNote : check?.status === 'done' ? t.aiMovieScriptCheckDoneNote(check.finishedAt, failed) : t.aiMovieScriptCheckNote}
                                  </p>
                                  {aiMovieScriptCheckError && <p className="feedback-note">{aiMovieScriptCheckError}</p>}
                                  {showAiMovieScriptCheckReport && !isRunning && (
                                    <div className="script-check-report">
                                      {report.map((entry) => (
                                        <div key={entry.beat} className="script-check-report-beat">
                                          <p className="script-check-report-title">
                                            {t.aiMovieScriptCheckBeatLabel(entry.beat, beatsPlot[entry.beat - 1]?.title?.[aiMovieLanguage] || beatsPlot[entry.beat - 1]?.title?.en)}
                                          </p>
                                          {entry.error ? (
                                            <p className="feedback-note">{t.aiMovieScriptCheckBeatFailed}</p>
                                          ) : entry.fixes?.length ? (
                                            <ul>
                                              {entry.fixes.map((fix, i) => (
                                                <li key={i}>{fix.scene ? `${t.aiMovieScriptCheckSceneLabel(fix.scene)} — ` : ''}{fix.fix}</li>
                                              ))}
                                            </ul>
                                          ) : (
                                            <p className="script-check-note">{t.scriptEditNoFixesNote}</p>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )
                            })()}

                            {screenplayBeats.some((b) => Array.isArray(b.scenes) && b.scenes.length > 0) && (
                              <a
                                className="breakdown-pdf-link"
                                href={`${BACKEND_URL}/api/ai-movie/projects/${aiMovieProjectId}/screenplay.pdf?lang=${aiMovieLanguage}`}
                              >
                                {t.aiMovieScreenplayPdfButton(aiMovieLanguage)}
                              </a>
                            )}
                            {screenplayBeats.some((b) => Array.isArray(b.scenes) && b.scenes.length > 0) && (
                              <a className="breakdown-pdf-link" href={`${BACKEND_URL}/api/ai-movie/projects/${aiMovieProjectId}/screenplay.docx?lang=${aiMovieLanguage}`}>
                                {aiMovieLanguage === 'hi' ? '📝 Screenplay Word (.docx) डाउनलोड करो (हिंदी dialogue)' : '📝 Download screenplay Word (.docx)'}
                              </a>
                            )}

                            {/* One beat's card at a time, navigated with Prev/Next rather than
                                a stacked list -- approving one auto-advances to the next, but
                                Prev/Next also lets you freely browse back to an already-approved
                                beat (it just shows read-only, badge and all) or ahead to
                                whatever's already sitting generated in the buffer. */}
                            {screenplayBeats.length > 0 && beat && (
                              <div className="ai-movie-screenplay-current-card">
                                <div className="ai-movie-screenplay-nav">
                                  <button
                                    type="button"
                                    className="ai-movie-screenplay-nav-button"
                                    onClick={() => {
                                      setAiMovieBeatTurnDirection('prev')
                                      setAiMovieScreenplayViewIndex((i) => Math.max(0, Math.min(i, screenplayBeats.length - 1) - 1))
                                    }}
                                    disabled={viewIndex === 0}
                                    aria-label="Earlier scenes"
                                  >
                                    ‹
                                  </button>
                                  <p className="bit-heading ai-movie-screenplay-nav-title">
                                    <span title={beatMeta?.title?.[aiMovieLanguage] ?? undefined}>{groupInfo ? `${groupInfo.act} · ${aiMovieLanguage === 'hi' ? `scenes ${groupInfo.from}–${groupInfo.to} / ${groupInfo.of}` : `${groupInfo.range} of ${groupInfo.of}`}` : t.aiMovieScreenplayBeatOfLabel(viewIndex + 1, screenplayBeats.length)}</span>
                                    {beat.status === 'approved' && (
                                      <span className="approved-badge ai-movie-screenplay-nav-badge">{t.approvedBadge}</span>
                                    )}
                                    {beat.status === 'approved' && beat.autoApproved && (
                                      <span className="ai-movie-auto-approved-note">{AI_MOVIE_AUTO_APPROVED_NOTE[aiMovieLanguage] ?? AI_MOVIE_AUTO_APPROVED_NOTE.en}</span>
                                    )}
                                  </p>
                                  <button
                                    type="button"
                                    className="ai-movie-screenplay-nav-button"
                                    onClick={() => {
                                      setAiMovieBeatTurnDirection('next')
                                      setAiMovieScreenplayViewIndex((i) => Math.min(screenplayBeats.length - 1, Math.min(i, screenplayBeats.length - 1) + 1))
                                    }}
                                    disabled={viewIndex === screenplayBeats.length - 1}
                                    aria-label="Later scenes"
                                  >
                                    ›
                                  </button>
                                </div>

                                {beat.status === 'generating' && (
                                  <p className="sidebar-section-note script-reel-note">{t.aiMovieScreenplayBeatWritingLabel}</p>
                                )}
                                {beat.status === 'not_started' && (
                                  <p className="sidebar-section-note script-reel-note">{t.aiMovieScreenplayBeatWaitingLabel}</p>
                                )}

                                {beat.status === 'error' && (
                                  <>
                                    <p className="feedback-note">{beat.feedback || t.aiMovieScreenplayBeatErrorLabel}</p>
                                    <button
                                      type="button"
                                      className="choose-button"
                                      onClick={() => handleRegenerateAiMovieScreenplayBeatClick(viewIndex, null)}
                                      disabled={isGeneratingAiMovieScreenplayBeat}
                                    >
                                      {isGeneratingAiMovieScreenplayBeat ? t.aiMovieGeneratingStageLabel : t.aiMovieScreenplayRetryButton}
                                    </button>
                                  </>
                                )}

                                {(beat.status === 'pending' || beat.status === 'approved') && (
                                  <>
                                    <details className="ai-movie-writing-plan">
                                    <summary>{aiMovieLanguage === 'hi' ? 'लिखने की योजना (advanced) — लंबाई, बढ़ाना, narration' : 'Writing plan for these scenes (advanced) — length, extend, narration'}</summary>
                                    <RuntimeSummary
                                      total={
                                        beat.scenes &&
                                        beat.scenes.reduce((sum, scene) => sum + effectiveAiMovieSceneMinutes(scene), 0) + aiMovieSongMinutes(beat)
                                      }
                                      target={effectiveAiMovieBeatMinutes(beatMeta, beat)}
                                      t={t}
                                      label={t.aiMovieTotalRuntimeLabel}
                                      mismatchNote={(isShort) => (isShort ? t.aiMovieBeatShortNote : t.aiMovieBeatLongNote)}
                                    />

                                    {(() => {
                                      const target = beatMeta?.runtimeMinutes
                                      const total = (beat.scenes ?? []).reduce((sum, scene) => sum + effectiveAiMovieSceneMinutes(scene), 0) + aiMovieSongMinutes(beat)
                                      if (typeof target !== 'number' || total >= target * 0.9) return null
                                      return (
                                        <div className="ai-movie-extend-to-target">
                                          <button
                                            type="button"
                                            className="choose-button"
                                            onClick={() => handleExtendAiMovieScreenplayBeatClick(viewIndex)}
                                            disabled={isGeneratingAiMovieScreenplayBeat}
                                          >
                                            {isGeneratingAiMovieScreenplayBeat ? t.aiMovieExtendingToTargetLabel : t.aiMovieExtendToTargetButton(target)}
                                          </button>
                                          <p className="ai-movie-scene-duration">{t.aiMovieExtendToTargetNote}</p>
                                        </div>
                                      )
                                    })()}

                                    {beat.status === 'approved' && Array.isArray(beat.scenes) && beat.scenes.length > 0 && (
                                      <div className="ai-movie-beat-narration">
                                        <button
                                          type="button"
                                          className="cancel-button ai-movie-revise-scene-button"
                                          onClick={() => {
                                            setAiMovieNarrationBeatIndex(aiMovieNarrationBeatIndex === viewIndex ? null : viewIndex)
                                            setAiMovieNarrationError(null)
                                          }}
                                          disabled={isWritingAiMovieDialogue}
                                        >
                                          {aiMovieNarrationBeatIndex === viewIndex ? t.aiMovieDialogueCancelButton : t.aiMovieBeatNarrationButton}
                                        </button>
                                        {aiMovieNarrationBeatIndex === viewIndex && (
                                          <div className="feedback-form">
                                            <p className="ai-movie-scene-duration">{t.aiMovieBeatNarrationNote}</p>
                                            <textarea
                                              className="feedback-textarea"
                                              value={aiMovieNarrationText}
                                              onChange={(e) => setAiMovieNarrationText(e.target.value)}
                                              placeholder={t.aiMovieBeatNarrationPlaceholder}
                                            />
                                            <button
                                              type="button"
                                              className="choose-button"
                                              onClick={() => handleWriteAiMovieBeatNarrationClick(viewIndex, aiMovieNarrationText)}
                                              disabled={isWritingAiMovieDialogue || !aiMovieNarrationText.trim()}
                                            >
                                              {aiMovieNarrationProgress
                                                ? t.aiMovieBeatNarrationProgress(aiMovieNarrationProgress.scene, aiMovieNarrationProgress.total)
                                                : t.aiMovieBeatNarrationSubmitButton}
                                            </button>
                                            {aiMovieNarrationError && <p className="feedback-note">{aiMovieNarrationError}</p>}
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    </details>

                                    {Array.isArray(beat.scenes) && beat.scenes.length > 0 && (() => {
                                      // Step 2 of the redesign: scene list | script page | the
                                      // selected scene's tools, so the page itself stays clean.
                                      const sceneIndex = Math.min(aiMovieSelectedSceneIndex, beat.scenes.length - 1)
                                      const scene = beat.scenes[sceneIndex]
                                      const reviseKey = `${viewIndex}-${sceneIndex}`
                                      const isReviseFormOpen = aiMovieRevisingSceneIndex === reviseKey
                                      const isAiWriting = isWritingAiMovieDialogue || isRevisingAiMovieScreenplayScene || isGeneratingAiMovieScreenplayBeat || isSubmittingAiMovieSceneEdit
                                      const workspace = (
                                        <div className={`script-workspace${isAiWriting ? ' is-ai-writing' : ''}`}>
                                          <aside className="script-navigator" aria-label={t.scriptScenesTitle}>
                                            <p className="script-panel-title">{t.scriptScenesTitle}</p>
                                            <div className="script-navigator-list">
                                              {actsView.sections.map((section, si) => section.kind === 'interval' ? (
                                                <p key={`i${si}`} className="script-nav-interval" role="separator">— INTERVAL —</p>
                                              ) : (
                                                <div key={`a${si}`} className="script-nav-act">
                                                  <p className="script-nav-act-title">{section.label}</p>
                                                  {section.scenes.map((f) => {
                                                    const navScene = f.scene
                                                    const here = f.beatIndex === viewIndex
                                                    return (
                                                      <button
                                                        key={`${f.beatIndex}-${f.sceneIndex}`}
                                                        type="button"
                                                        className={`script-nav-item${here && f.sceneIndex === sceneIndex ? ' is-active' : ''}`}
                                                        onClick={() => { if (here) selectAiMovieScene(f.sceneIndex, true); else { aiMovieJumpScene.current = f.sceneIndex; setAiMovieBeatTurnDirection(f.beatIndex > viewIndex ? 'next' : 'prev'); setAiMovieScreenplayViewIndex(f.beatIndex) } }}
                                                        draggable={!isAiWriting && here}
                                                        onDragStart={(e) => { aiMovieDragFrom.current = f.sceneIndex; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(f.sceneIndex)) } catch { /* some browsers need data to start a drag */ } }}
                                                        onDragOver={(e) => { if (aiMovieDragFrom.current !== null && here) e.preventDefault() }}
                                                        onDrop={(e) => { e.preventDefault(); const from = aiMovieDragFrom.current; aiMovieDragFrom.current = null; if (from !== null && here) moveAiMovieSceneTo(viewIndex, from, f.sceneIndex) }}
                                                        onDragEnd={() => { aiMovieDragFrom.current = null }}
                                                        title={navScene.tag?.tag ? `${navScene.tag.tag}${navScene.tag.note ? ` — ${navScene.tag.note}` : ''}` : undefined}
                                                      >
                                                        {navScene.tag?.tag && <span className={`script-nav-tag is-${navScene.tag.tag}`} aria-hidden="true" />}
                                                        <span className="script-nav-number">{f.number}</span>
                                                        <span className="script-nav-heading">{navScene.sceneHeading?.en ?? ''}</span>
                                                        <span className="script-nav-duration">{t.aiMovieShortDuration(effectiveAiMovieSceneMinutes(navScene))}</span>
                                                      </button>
                                                    )
                                                  })}
                                                </div>
                                              ))}
                                            </div>
                                          </aside>

                                          <div className="script-page-column">
                                            <div className="script-theme-switch" role="group" aria-label={t.scriptThemeLabel}>
                                        {['light', 'dark'].map((mode) => (
                                          <button
                                            key={mode}
                                            type="button"
                                            className={`script-theme-option${scriptTheme === mode ? ' is-active' : ''}`}
                                            onClick={() => changeScriptTheme(mode)}
                                          >
                                            {mode === 'light' ? t.scriptThemeLight : t.scriptThemeDark}
                                          </button>
                                        ))}
                                        <button type="button" className={`script-theme-option script-edit-mode-toggle${aiEditMode ? ' is-active' : ''}`} aria-pressed={aiEditMode}
                                          onClick={() => { const next = !aiEditMode; setAiEditMode(next); if (next && !aiMovieEditingScene && !isAiWriting) startEditingAiMovieScene(viewIndex, sceneIndex, scene) }}>
                                          {aiEditMode ? t.editModeOff : t.editModeOn}
                                        </button>
                                      </div>
                                      <div className="script-zoom" role="group" aria-label={t.pageZoomLabel}>
                                        <button type="button" onClick={() => changeAiScriptZoom(aiScriptZoom - 0.1)} aria-label={t.pageZoomOut} disabled={aiScriptZoom <= 0.5}>−</button>
                                        <button type="button" className="script-zoom-value" onClick={() => changeAiScriptZoom(1)} title={t.pageZoomReset}>{Math.round(aiScriptZoom * 100)}%</button>
                                        <button type="button" onClick={() => changeAiScriptZoom(aiScriptZoom + 0.1)} aria-label={t.pageZoomIn} disabled={aiScriptZoom >= 2.5}>+</button>
                                      </div>
                                            <div className="script-stage">
                                              <div
                                                key={`beat-${viewIndex}`}
                                                className={`script-page script-page-${scriptTheme} script-turn-${aiMovieBeatTurnDirection}`}
                                                style={aiScriptZoom === 1 ? undefined : { zoom: aiScriptZoom }}
                                              >
                                                {beat.scenes.map((scene, sceneIndex) => aiMovieEditingScene?.key === `${viewIndex}-${sceneIndex}` ? (
                                                  renderAiMovieEditableScene(viewIndex, sceneIndex, sceneNumberOffset + sceneIndex + 1)
                                                ) : (
                                                  <div
                                                    key={sceneIndex}
                                                    id={`script-scene-${sceneIndex}`}
                                                    className={`script-scene${sceneIndex === Math.min(aiMovieSelectedSceneIndex, beat.scenes.length - 1) ? ' is-selected' : ''}`}
                                                    style={{ '--scene-order': sceneIndex }}
                                                    onClick={() => selectAiMovieScene(sceneIndex, false)}
                                                    onDoubleClick={() => !aiMovieEditingScene && startEditingAiMovieScene(viewIndex, sceneIndex, scene)}
                                                    title={t.scriptEditDoubleClickHint}
                                                  >
                                                    <p className="script-slug">
                                                      <span className="script-scene-number script-scene-number-left">{sceneNumberOffset + sceneIndex + 1}</span>
                                                      {scene.sceneHeading?.[aiMovieLanguage] ?? scene.sceneHeading?.en ?? ''}
                                                      <span className="script-scene-number script-scene-number-right">{sceneNumberOffset + sceneIndex + 1}</span>
                                                    </p>
                                          {Array.isArray(scene.content) && scene.content.length > 0 ? (
                                            scene.content.map((block, blockIndex) =>
                                              block.type === 'dialogue' ? (
                                                <div key={blockIndex} className="script-dialogue">
                                                  <p className="script-character">{aiMovieDialogueCharacterCue(scene.content, blockIndex)}</p>
                                                  {block.parenthetical?.en && (
                                                    <p className="script-parenthetical">
                                                      ({block.parenthetical[aiMovieLanguage] || block.parenthetical.en})
                                                    </p>
                                                  )}
                                                  <p className="script-line">{block.line?.[aiMovieLanguage] ?? block.line?.en ?? ''}</p>
                                                </div>
                                              ) : block.type === 'transition' ? (
                                                <p key={blockIndex} className="script-transition">{block.transition}</p>
                                              ) : (
                                                <p key={blockIndex} className="script-action">{block.text?.[aiMovieLanguage] ?? block.text?.en ?? ''}</p>
                                              )
                                            )
                                          ) : (
                                            <>
                                              <p className="script-action">{scene.action?.[aiMovieLanguage] ?? scene.action?.en ?? ''}</p>
                                              {Array.isArray(scene.dialogue) && scene.dialogue.map((line, lineIndex) => (
                                                <div key={lineIndex} className="script-dialogue">
                                                  <p className="script-character">{line.character}</p>
                                                  <p className="script-line">{line.line?.[aiMovieLanguage] ?? line.line?.en ?? ''}</p>
                                                </div>
                                              ))}
                                            </>
                                          )}
                                                  </div>
                                                ))}
                                              </div>
                                              {/* Rendered straight into <body> so no animated parent can
                                                  stop them covering the real screen edges. */}
                                              {createPortal(
                                                <div className={`script-letterbox-layer${isAiWriting ? ' is-ai-writing' : ''}`} aria-hidden="true">
                                                  <div className="script-letterbox script-letterbox-top" />
                                                  <div className="script-letterbox script-letterbox-bottom">
                                                    <span className="script-letterbox-label">{t.scriptAiWritingLabel}</span>
                                                  </div>
                                                </div>,
                                                document.body
                                              )}
                                            </div>
                                          </div>

                                          <aside className="script-tools" aria-label={t.scriptSelectedSceneTitle(sceneNumberOffset + sceneIndex + 1)}>
                                            <p className="script-panel-title">{t.scriptSelectedSceneTitle(sceneNumberOffset + sceneIndex + 1)}</p>
                                            <p className="script-tools-heading">{scene.sceneHeading?.[aiMovieLanguage] ?? scene.sceneHeading?.en ?? ''}</p>
                                            <div className="script-tools-meta" key={`meta-${viewIndex}-${sceneIndex}`}>
                                            <span>{t.aiMovieSceneDurationLabel(effectiveAiMovieSceneMinutes(scene))}</span>
                                            {scene.characters?.[aiMovieLanguage] && <span>{scene.characters[aiMovieLanguage]}</span>}
                                            {scene.card && (
                                              <span>
                                                {t.aiMovieScenePurposeLabels[scene.card.purpose] ?? scene.card.purpose}
                                                {' · '}
                                                {scene.card.emotion?.[aiMovieLanguage] || scene.card.emotion?.en} {scene.card.intensity}/10
                                                {' · '}
                                                {scene.card.turn?.[aiMovieLanguage] || scene.card.turn?.en}
                                              </span>
                                            )}
                                            </div>
                                            <AiMovieSceneTools backendUrl={BACKEND_URL} projectId={aiMovieProjectId} beatIndex={viewIndex} sceneIndex={sceneIndex} sceneCount={beat.scenes.length}
                                              sceneNumber={sceneNumberOffset + sceneIndex + 1} tag={scene.tag ?? null} language={aiMovieLanguage} canUndo={(aiMovieBackfillResult?.removedScenes ?? []).length > 0} disabled={isAiWriting || Boolean(aiMovieEditingScene)}
                                              onChanged={async (picked) => { await refreshAiMovieScreenplayNow(aiMovieProjectId); if (Number.isInteger(picked?.sceneIndex)) setAiMovieSelectedSceneIndex(Math.max(0, picked.sceneIndex)) }} />
                                            <AiMovieMultiChange backendUrl={BACKEND_URL} projectId={aiMovieProjectId} draftId={currentDraft?.id ?? null} language={aiMovieLanguage} disabled={isAiWriting || Boolean(aiMovieEditingScene)}
                                              onChanged={async () => { await refreshAiMovieScreenplayNow(aiMovieProjectId) }} />
                                            <AiMovieRename backendUrl={BACKEND_URL} projectId={aiMovieProjectId} language={aiMovieLanguage} disabled={isAiWriting || Boolean(aiMovieEditingScene)}
                                              names={(aiMovieBackfillResult?.characterArc ?? []).map((c) => c?.name).filter(Boolean)}
                                              onChanged={async () => {
                                                // the whole project is read again (the name changed in every stage); the person must stay where they were: the stage, the beat and the scene
                                                const keepView = aiMovieView; const keepStage = aiMovieFocusedStage; const keepBeat = aiMovieScreenplayViewIndex; const keepScene = aiMovieSelectedSceneIndex; const keepOpen = aiMovieExpandedStages
                                                await loadAiMovieProject(aiMovieProjectId)
                                                setAiMovieView(keepView)
                                                setTimeout(() => { setAiMovieFocusedStage(keepStage ?? 'screenplay'); setAiMovieExpandedStages({ ...keepOpen, screenplay: true }); setAiMovieScreenplayViewIndex(keepBeat); setAiMovieSelectedSceneIndex(keepScene) }, 350)
                                              }} />
                                            <div className="script-tools-actions">
                                              {aiMovieEditingScene?.key === reviseKey ? (
                                                <p className="script-tools-editing-note">{t.scriptEditEditingNote}</p>
                                              ) : (
                                                <button
                                                  type="button"
                                                  className="choose-button script-edit-start-button"
                                                  onClick={() => startEditingAiMovieScene(viewIndex, sceneIndex, scene)}
                                                  disabled={Boolean(aiMovieEditingScene) || isAiWriting}
                                                >
                                                  {t.scriptEditStartButton}
                                                </button>
                                              )}
                                              {aiMovieSceneEditFixes?.key === reviseKey && (
                                                <div className="script-edit-fixes">
                                                  <p className="script-panel-title">{t.scriptEditFixesTitle}</p>
                                                  {aiMovieSceneEditFixes.fixes.length === 0 ? (
                                                    <p>{t.scriptEditNoFixesNote}</p>
                                                  ) : (
                                                    <ul>
                                                      {aiMovieSceneEditFixes.fixes.map((fix, fixIndex) => <li key={fixIndex}>{fix}</li>)}
                                                    </ul>
                                                  )}
                                                </div>
                                              )}
                                          <button
                                            type="button"
                                            className="cancel-button ai-movie-revise-scene-button"
                                            onClick={() => {
                                              setAiMovieRevisingSceneIndex(isReviseFormOpen ? null : reviseKey)
                                              setAiMovieReviseSceneText('')
                                            }}
                                            disabled={isRevisingAiMovieScreenplayScene}
                                          >
                                            {isReviseFormOpen ? t.aiMovieReviseSceneCancelButton : t.aiMovieReviseSceneButton}
                                          </button>
                                          {isReviseFormOpen && (
                                            <div className="feedback-form">
                                              <textarea
                                                className="feedback-textarea"
                                                value={aiMovieReviseSceneText}
                                                onChange={(e) => setAiMovieReviseSceneText(e.target.value)}
                                                placeholder={t.aiMovieReviseScenePlaceholder}
                                              />
                                              <button
                                                type="button"
                                                className="choose-button"
                                                onClick={() => handleReviseAiMovieScreenplaySceneClick(viewIndex, sceneIndex, aiMovieReviseSceneText)}
                                                disabled={isRevisingAiMovieScreenplayScene}
                                              >
                                                {isRevisingAiMovieScreenplayScene ? t.aiMovieRevisingSceneLabel : t.aiMovieReviseSceneSubmitButton}
                                              </button>
                                            </div>
                                          )}

                                          {beat.status === 'approved' && (() => {
                                            const dialogueKey = `${viewIndex}-${sceneIndex}`
                                            const isDialogueFormOpen = aiMovieDialogueSceneIndex === dialogueKey
                                            const hasDialogueResult = Array.isArray(scene.content) || Array.isArray(scene.dialogue)
                                            const hasAnyDialogueLines = Array.isArray(scene.content)
                                              ? scene.content.some((block) => block.type === 'dialogue')
                                              : Array.isArray(scene.dialogue) && scene.dialogue.length > 0
                                            return (
                                              <>
                                                {hasDialogueResult && !hasAnyDialogueLines && (
                                                  <p className="ai-movie-scene-duration">{t.aiMovieNoDialogueNeededNote}</p>
                                                )}
                                                <button
                                                  type="button"
                                                  className="cancel-button ai-movie-revise-scene-button"
                                                  onClick={() => {
                                                    setAiMovieDialogueSceneIndex(isDialogueFormOpen ? null : dialogueKey)
                                                    setAiMovieDialogueInstructionText('')
                                                  }}
                                                  disabled={isWritingAiMovieDialogue}
                                                >
                                                  {isDialogueFormOpen
                                                    ? t.aiMovieDialogueCancelButton
                                                    : hasDialogueResult
                                                      ? t.aiMovieRewriteDialogueButton
                                                      : t.aiMovieWriteDialogueButton}
                                                </button>
                                                {isDialogueFormOpen && (
                                                  <div className="feedback-form">
                                                    <textarea
                                                      className="feedback-textarea"
                                                      value={aiMovieDialogueInstructionText}
                                                      onChange={(e) => setAiMovieDialogueInstructionText(e.target.value)}
                                                      placeholder={t.aiMovieDialoguePlaceholder}
                                                    />
                                                    <button
                                                      type="button"
                                                      className="choose-button"
                                                      onClick={() =>
                                                        handleWriteAiMovieDialogueClick(viewIndex, sceneIndex, aiMovieDialogueInstructionText)
                                                      }
                                                      disabled={isWritingAiMovieDialogue}
                                                    >
                                                      {isWritingAiMovieDialogue ? t.aiMovieWritingDialogueLabel : t.aiMovieDialogueSubmitButton}
                                                    </button>
                                                  </div>
                                                )}
                                                {aiMovieDialogueError?.key === dialogueKey && (
                                                  <p className="feedback-note">{aiMovieDialogueError.message}</p>
                                                )}
                                              </>
                                            )
                                          })()}
                                            </div>
                                          </aside>
                                        </div>
                                      )
                                      const voiceOrb = <AiMovieVoiceOrb backendUrl={BACKEND_URL} language={aiMovieLanguage} sceneNumber={sceneNumberOffset + sceneIndex + 1} onSend={(text) => { setAduPending(text); setAduTalkNonce((n) => n + 1) }} onOpenChat={() => setAduTalkNonce((n) => n + 1)} />
                                      return aiEditMode ? <>{createPortal(<div className="ai-movie-screenplay-current-card is-edit-mode"><p className="script-edit-mode-hint">{t.editModeHint}</p>{workspace}</div>, document.body)}{voiceOrb}</> : <>{workspace}{voiceOrb}</>
                                    })()}

                                    {/* Song beats (the Beat Sheet says "song") get a song sheet:
                                        everything except the lyrics, which a real lyricist writes. */}
                                    {isAiMovieSongBeat(beatMeta) && Array.isArray(beat.scenes) && (
                                      <div className="ai-movie-song-sheet">
                                        {beat.song && (
                                          <>
                                            <p className="bit-heading">
                                              {t.aiMovieSongSheetLabel}: "{beat.song.workingTitle?.[aiMovieLanguage] || beat.song.workingTitle?.en}" · {t.aiMovieSceneDurationLabel(beat.song.durationMinutes)}
                                            </p>
                                            {[
                                              ['aiMovieSongSituationLabel', beat.song.situation],
                                              ['aiMovieSongPurposeLabel', beat.song.storyPurpose],
                                              ['aiMovieSongMoodLabel', beat.song.mood],
                                              ['aiMovieSongMusicLabel', beat.song.musicStyle],
                                              ['aiMovieSongSingersLabel', beat.song.singers],
                                              ['aiMovieSongLyricistBriefLabel', beat.song.lyricistBrief],
                                            ].map(([labelKey, value]) => (
                                              <p key={labelKey}>
                                                <strong>{t[labelKey]}:</strong> {value?.[aiMovieLanguage] || value?.en}
                                              </p>
                                            ))}
                                            <p><strong>{t.aiMovieSongPicturizationLabel}:</strong></p>
                                            {(beat.song.picturization ?? []).map((part, partIndex) => (
                                              <p key={partIndex} className="ai-movie-song-part">
                                                <strong>{part.section}</strong> — {part.visuals?.[aiMovieLanguage] || part.visuals?.en}
                                              </p>
                                            ))}
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          className="ai-movie-revise-scene-button"
                                          onClick={() => handleWriteAiMovieSongSheetClick(viewIndex)}
                                          disabled={isWritingAiMovieSongSheet}
                                        >
                                          {isWritingAiMovieSongSheet
                                            ? t.aiMovieWritingSongSheetLabel
                                            : beat.song
                                              ? t.aiMovieRewriteSongSheetButton
                                              : t.aiMovieWriteSongSheetButton}
                                        </button>
                                      </div>
                                    )}

                                    {/* Script Doctor: per-beat review, nothing changes until the user
                                        clicks. Scene notes apply straight to that scene's Request
                                        Changes; whole-beat notes only pre-fill a box (a whole-beat
                                        rewrite replaces its scenes and dialogue). */}
                                    {Array.isArray(beat.scenes) && beat.scenes.length > 0 && (
                                      <div className="ai-movie-doctor">
                                        <button
                                          type="button"
                                          className="ai-movie-revise-scene-button"
                                          onClick={() => handleRunAiMovieScriptDoctorClick(viewIndex)}
                                          disabled={isRunningAiMovieScriptDoctor || isRevisingAiMovieScreenplayScene}
                                        >
                                          {isRunningAiMovieScriptDoctor
                                            ? t.aiMovieDoctorRunningLabel
                                            : beat.doctorNotes
                                              ? t.aiMovieDoctorRerunButton
                                              : t.aiMovieDoctorButton}
                                        </button>
                                        {beat.doctorNotes && beat.doctorNotes.notes.length === 0 && (
                                          <p className="ai-movie-scene-card">{t.aiMovieDoctorNoNotes}</p>
                                        )}
                                        {beat.doctorNotes?.notes.map((note, noteIndex) => {
                                          const currentSceneIndex = note.sceneNumber > 0 ? aiMovieDoctorNoteSceneIndex(beat.scenes, note) : null
                                          return (
                                            <div key={noteIndex} className={`ai-movie-doctor-note ai-movie-doctor-${note.severity}`}>
                                              <p className="ai-movie-doctor-note-title">
                                                {note.severity === 'major' ? t.aiMovieDoctorMajor : t.aiMovieDoctorMinor}
                                                {' · '}
                                                {note.sceneNumber > 0
                                                  ? t.aiMovieDoctorSceneLabel(sceneNumberOffset + (currentSceneIndex >= 0 ? currentSceneIndex : note.sceneNumber - 1) + 1)
                                                  : t.aiMovieDoctorWholeBeatLabel}
                                                {' · '}
                                                {t.aiMovieDoctorCategoryLabels[note.category] ?? note.category}
                                              </p>
                                              <p>{note.problem?.[aiMovieLanguage] || note.problem?.en}</p>
                                              <p><strong>{t.aiMovieDoctorFixLabel}:</strong> {note.fix?.[aiMovieLanguage] || note.fix?.en}</p>
                                              {note.applied ? (
                                                <p className="ai-movie-scene-card">{t.aiMovieDoctorAppliedLabel}</p>
                                              ) : note.sceneNumber > 0 ? (
                                                currentSceneIndex >= 0 ? (
                                                  <button
                                                    type="button"
                                                    className="ai-movie-revise-scene-button"
                                                    onClick={() => handleReviseAiMovieScreenplaySceneClick(viewIndex, currentSceneIndex, note.fix.en, noteIndex)}
                                                    disabled={isRevisingAiMovieScreenplayScene}
                                                  >
                                                    {isRevisingAiMovieScreenplayScene ? t.aiMovieDoctorApplyingLabel : t.aiMovieDoctorApplyButton}
                                                  </button>
                                                ) : (
                                                  <p className="ai-movie-scene-card">{t.aiMovieDoctorSceneChangedLabel}</p>
                                                )
                                              ) : (
                                                <button
                                                  type="button"
                                                  className="ai-movie-revise-scene-button"
                                                  onClick={() => setAiMovieDoctorBeatFixText(note.fix?.en ?? '')}
                                                >
                                                  {t.aiMovieDoctorUseInRequestChangesButton}
                                                </button>
                                              )}
                                            </div>
                                          )
                                        })}
                                        {aiMovieDoctorBeatFixText !== null && (
                                          <div className="feedback-form">
                                            <p className="feedback-note">{t.aiMovieDoctorWholeBeatWarning}</p>
                                            <textarea
                                              className="feedback-textarea"
                                              value={aiMovieDoctorBeatFixText}
                                              onChange={(e) => setAiMovieDoctorBeatFixText(e.target.value)}
                                            />
                                            <button
                                              className="choose-button"
                                              onClick={async () => {
                                                await handleRegenerateAiMovieScreenplayBeatClick(viewIndex, aiMovieDoctorBeatFixText)
                                                setAiMovieDoctorBeatFixText(null)
                                              }}
                                              disabled={isGeneratingAiMovieScreenplayBeat || !aiMovieDoctorBeatFixText.trim()}
                                            >
                                              {isGeneratingAiMovieScreenplayBeat ? t.submittingFeedback : t.submitFeedback}
                                            </button>
                                            <button type="button" className="cancel-button" onClick={() => setAiMovieDoctorBeatFixText(null)}>
                                              {t.aiMovieReviseSceneCancelButton}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    )}

                                    {/* The INTERVAL is placed by hand (the user's choice), one per
                                        film -- placing it on another beat simply moves it. */}
                                    {aiMovieBackfillResult?.intervalAfterBeat === viewIndex ? (
                                      <div className="ai-movie-interval-marker">
                                        <span>{t.aiMovieIntervalMarker}</span>
                                        <button
                                          type="button"
                                          className="ai-movie-revise-scene-button"
                                          onClick={() => handleSetAiMovieIntervalClick(null)}
                                          disabled={isSavingAiMovieInterval}
                                        >
                                          {t.aiMovieRemoveIntervalButton}
                                        </button>
                                      </div>
                                    ) : (
                                      aiMovieIntervalAllowedAfterBeat(beatsPlot, viewIndex) && (
                                        <button
                                          type="button"
                                          className="ai-movie-revise-scene-button"
                                          onClick={() => handleSetAiMovieIntervalClick(viewIndex)}
                                          disabled={isSavingAiMovieInterval}
                                        >
                                          {t.aiMovieSetIntervalButton(Math.round(aiMovieMinutesAtEndOfBeat(beatsPlot, viewIndex)) || null)}
                                        </button>
                                      )
                                    )}

                                    {beat.feedback && (
                                      <p className="feedback-note">
                                        <strong>{t.changesRequestedBadge}</strong> "{beat.feedback}"
                                      </p>
                                    )}

                                    {beat.status === 'pending' && (
                                      <div className="approval-section">
                                        <div className="approval-buttons">
                                          <button
                                            className="approve-button"
                                            onClick={() => handleApproveAiMovieScreenplayBeatClick(viewIndex)}
                                            disabled={isApprovingAiMovieScreenplayBeat}
                                          >
                                            {t.approveButton}
                                          </button>
                                          <button
                                            className="cancel-button"
                                            onClick={() => setShowAiMovieScreenplayBeatFeedbackForm(!showAiMovieScreenplayBeatFeedbackForm)}
                                          >
                                            {t.requestChangesButton}
                                          </button>
                                        </div>

                                        {showAiMovieScreenplayBeatFeedbackForm && (
                                          <div className="feedback-form">
                                            <textarea
                                              className="feedback-textarea"
                                              value={aiMovieScreenplayBeatFeedbackText}
                                              onChange={(e) => setAiMovieScreenplayBeatFeedbackText(e.target.value)}
                                              placeholder={t.feedbackPlaceholder}
                                            />
                                            <button
                                              className="choose-button"
                                              onClick={() => handleRegenerateAiMovieScreenplayBeatClick(viewIndex, aiMovieScreenplayBeatFeedbackText)}
                                              disabled={isGeneratingAiMovieScreenplayBeat || !aiMovieScreenplayBeatFeedbackText.trim()}
                                            >
                                              {isGeneratingAiMovieScreenplayBeat ? t.submittingFeedback : t.submitFeedback}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })()}

                  {aiMovieStageError && <p className="feedback-note">{aiMovieStageError}</p>}
                  {!getAiMovieCurrentStage(aiMovieStageStatus) && (
                    <p className="sidebar-section-note">{t.aiMovieAllStagesLockedNote}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {productionView && (
            <div className="concept-page concept-page-wide">
              <AutoProductionStatus backendUrl={BACKEND_URL} projectId={aiMovieProjectId} onOpenStoryboard={() => setAiMovieView('storyboardDesigner')} />
              <ProductionStudio workspace={productionView} projectId={aiMovieProjectId} backendUrl={BACKEND_URL} onNavigate={(view) => { setAiMovieView(view); window.scrollTo({ top: 0 }) }} />
            </div>
          )}

          {Object.keys(AI_MOVIE_STUDIO_VIEWS).includes(aiMovieView) && (
            <div className="concept-page">
              <AiMovieStudio view={aiMovieView} projectId={aiMovieProjectId} backendUrl={BACKEND_URL} />
            </div>
          )}


          {aiMovieView === 'reference' && (
          <div className="concept-page">
            <div className="format-picker">
              <h4 className="format-picker-title">{t.aiMovieReferenceHeading}</h4>
              <p className="sidebar-section-note">{t.aiMovieReferenceIntro}</p>

              <textarea
                className="skip-ahead-textarea"
                value={aiMovieReferenceText}
                onChange={(e) => setAiMovieReferenceText(e.target.value)}
                placeholder={t.aiMovieReferencePastePlaceholder}
              />

              <div className="import-export-row">
                <button
                  type="button"
                  className="choose-button"
                  onClick={handleAddAiMovieReferenceTextClick}
                  disabled={isAddingAiMovieReferenceText || !aiMovieReferenceText.trim()}
                >
                  {isAddingAiMovieReferenceText ? t.aiMovieReferenceAddingLabel : t.aiMovieReferenceAddButton}
                </button>
                <button
                  type="button"
                  className="import-export-button"
                  onClick={() => aiMovieReferenceFileInputRef.current?.click()}
                  disabled={isUploadingAiMovieReferenceFile}
                >
                  <span className="import-export-icon">{ICONS.upload}</span>
                  {isUploadingAiMovieReferenceFile ? t.aiMovieReferenceUploadingLabel : t.aiMovieReferenceUploadButton}
                </button>
              </div>
              <input
                type="file"
                accept=".pdf,.doc,.docx,.txt,.md,.markdown,.zip"
                multiple
                ref={aiMovieReferenceFileInputRef}
                onChange={handleAiMovieReferenceFileSelected}
                style={{ display: 'none' }}
              />

              {aiMovieReferenceError && <p className="feedback-note">{aiMovieReferenceError}</p>}

              {aiMovieReferenceFileList.length > 0 && !aiMovieAnalyzeInput.trim() && (
                <button
                  type="button"
                  className="choose-button ai-movie-generate-from-reference-button"
                  onClick={handleGenerateAiMovieFromReferenceClick}
                  disabled={isGeneratingAiMovieFromReference}
                >
                  {isGeneratingAiMovieFromReference ? t.aiMovieGeneratingFromReferenceLabel : t.aiMovieGenerateFromReferenceButton}
                </button>
              )}

              {aiMovieReferenceFileList.length === 0 ? (
                <p className="sidebar-section-note">{t.aiMovieReferenceEmptyNote}</p>
              ) : (
                aiMovieReferenceFileList.map((file) => (
                  <div key={file.id} className="ai-movie-reference-row">
                    <span className="ai-movie-reference-label">
                      [{file.category}] {file.label || t.aiMovieReferenceUntitledLabel}
                    </span>
                    <button
                      className="sidebar-history-icon-button"
                      onClick={() => handleDeleteAiMovieReferenceFileClick(file.id)}
                      title={t.aiMovieReferenceRemoveTitle}
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
          )}
        </main>
      </div>
    )
  }

  return (
    <DictationContext.Provider value={{ t, dictationLanguage, onDictationLanguageChange: handleDictationLanguageChange }}>
    <div className="app-shell">
      <AduWorkBar currentUser={currentUser} t={t} appMode={appMode} onOpenAdu={() => setAduOpenNonce((v) => v + 1)} onOpenProject={(w) => continueDraft({ module: w.module, projectRef: w.projectRef, resumeContext: {}, currentStage: null })} />
          <FloatingAgentWidget
        currentUser={currentUser}
        t={t}
        onRunCompleted={() => loadProjectList()}
        onOpenProject={(id) => { setActiveAgent('story'); loadProject(id) }}
        draftCtx={aduDraftCtx}
      />
      {draftDashboard && <ErrorBoundary inline onClose={() => setDraftDashboard(null)}><Suspense fallback={null}><DraftDashboard module={draftDashboard.module} projectRef={draftDashboard.projectRef} backendUrl={BACKEND_URL} onContinue={continueDraft} onClose={() => setDraftDashboard(null)} onOpenDirect={openProjectDirect} onReviewRequest={(d) => { setDraftDashboard(null); if (!currentDraft && d.id) setAduReviewDraft({ id: d.id, module: d.module, projectRef: d.projectRef, title: 'Draft' }); setAduRequestId(d.openRequest?.id ?? null); setTimeout(() => setAduRequestId(null), 1500) }} /></Suspense></ErrorBoundary>}
      <div className="mobile-topbar">
        <button className="mobile-menu-button" onClick={() => setIsSidebarOpen(true)} aria-label={t.openMenuLabel}>
          ☰
        </button>
        <span className="mobile-topbar-title">{conceptId ? sidebarProjectLabel : t.heading}</span>
      </div>

      {isSidebarOpen && <div className="sidebar-overlay" onClick={() => setIsSidebarOpen(false)} />}

      <aside className={`sidebar ${isSidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-header">
          <button
            className="sidebar-home-button"
            onClick={handleGoHomeClick}
            disabled={isScopedToOneProject}
            aria-label={t.heading}
          >
            <span className="sidebar-logo">{ICONS.clapperboard}</span>
            <span className="sidebar-title">
              {conceptId ? (
                (() => {
                  const { main, sub } = splitProjectTitleForSidebar(sidebarProjectLabel)
                  return sub ? (
                    <>
                      <span className="sidebar-title-main">{main}</span>
                      <span className="sidebar-title-sub">{sub}</span>
                    </>
                  ) : (
                    main
                  )
                })()
              ) : (
                t.heading
              )}
            </span>
          </button>
          <button className="sidebar-close-button" onClick={() => setIsSidebarOpen(false)} aria-label={t.closeMenuLabel}>
            ✕
          </button>
        </div>

        <div className="current-user-row">
          <span className="current-user-name">{currentUser.name}</span>
          <button className="logout-button" onClick={handleLogoutClick}>{t.logoutButton}</button>
        </div>

        {currentUser.role === 'admin' && (
          <div className="manage-users-panel">
            <button className="import-export-button" onClick={handleToggleManageUsers}>
              {t.manageUsersButton}
            </button>
            {showManageUsers && (
              <div className="manage-users-list">
                {users.map((u) => (
                  <div key={u.id} className="manage-users-row">
                    <span>
                      {u.name}{' '}
                      <span className="breakdown-item-meta">
                        ({u.username} — {u.role}{u.project_title ? ` — ${u.project_title}` : ''})
                      </span>
                      {isWriterRole(u.role) && (
                        <span className="breakdown-item-meta"> · {u.last_worked_at
                          ? t.writerLastWorked(new Date(u.last_worked_at).toLocaleString(), u.last_worked_state?.stage === 'screenplay' ? `${t.stageScreenplayLabel}: ${(u.last_worked_state.groupIndex ?? 0) + 1}.${(u.last_worked_state.sceneIndex ?? 0) + 1}` : t.stageIdeaLabel)
                          : t.writerNeverWorked}</span>
                      )}
                    </span>
                    {isWriterRole(u.role) && (
                      <button className="breakdown-action-button" onClick={() => toggleWorkDetails(u.id)}>{t.workDetailsButton}</button>
                    )}
                    <button className="breakdown-action-button crew-member-remove" onClick={() => handleDeleteUserClick(u.id)}>
                      {t.removeCrewMemberButton}
                    </button>
                    {workDetails?.userId === u.id && (
                      <div className="work-details" style={{ flexBasis: '100%' }}>
                        {workDetails.episodes.length === 0 ? <p className="breakdown-item-meta">{t.workDetailsNone}</p> : (
                          <>
                            {workDetails.episodes.map((e) => (
                              <p key={String(e.episode_index)} className="breakdown-item-meta">
                                <strong>{t.workEpisode(e.episode_index)}</strong> — {t.workEpisodeLine(e)} — {t.workFirstLast(new Date(e.first_at).toLocaleString(), new Date(e.last_at).toLocaleString())}
                              </p>
                            ))}
                            <p className="breakdown-item-meta"><strong>{t.workRecent}</strong></p>
                            {workDetails.recent.map((r, i) => (
                              <p key={i} className="breakdown-item-meta">
                                {new Date(r.at).toLocaleString()} — {t.workEpisode(r.episode_index)}{r.scene_index !== null ? `, ${r.scene_index + 1}` : ''}: {t.workActions[r.action] ?? r.action}
                              </p>
                            ))}
                            <p className="breakdown-item-meta">{t.workDetailsNote}</p>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <form className="crew-add-form" onSubmit={handleCreateUserSubmit}>
                  <MicInput placeholder={t.crewNameLabel} value={newUserName} onChange={(e) => setNewUserName(e.target.value)} autoComplete="off" />
                  <input type="text" placeholder={t.usernameLabel} value={newUserUsername} onChange={(e) => setNewUserUsername(e.target.value)} autoComplete="off" name="new-user-username" />
                  <input type="text" placeholder={t.passwordLabel} value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} autoComplete="off" name="new-user-password" spellCheck={false} />
                  <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value)}>
                    <option value="production_manager">{t.roleProductionManager}</option>
                    <option value="director">{t.roleDirector}</option>
                    <option value="production">{t.roleProductionOnly}</option>
                    <option value="screenplay_writer">{t.roleScreenplayWriter}</option>
                    <option value="independent_writer">{t.roleIndependentWriter}</option>
                    <option value="designer">Designer (design tasks only)</option>
                    <option value="admin">{t.roleAdmin}</option>
                  </select>
                  {newUserRole !== 'admin' && newUserRole !== 'production' && newUserRole !== 'designer' && newUserRole !== 'independent_writer' && (
                    <select value={newUserConceptId} onChange={(e) => setNewUserConceptId(e.target.value)}>
                      <option value="">{t.assignProjectPlaceholder}</option>
                      {projectHistory.filter((p) => newUserRole !== 'screenplay_writer' || (p.projectType ?? 'story') === 'story').map((p) => (
                        <option key={p.id} value={p.id}>{p.title || p.conceptText?.slice(0, 40) || `#${p.id}`}</option>
                      ))}
                    </select>
                  )}
                  <button
                    className="breakdown-action-button"
                    type="submit"
                    disabled={isCreatingUser}
                  >
                    {t.addCrewMemberButton}
                  </button>
                </form>
                {userManagementError && <p className="feedback-note">{userManagementError}</p>}
              </div>
            )}
          </div>
        )}

        {(!isScopedToOneProject || isProductionOnly) && (
          <button className="new-idea-button" onClick={handleNewIdeaClick}>
            <span className="new-idea-icon">{ICONS.lightbulb}</span>
            {activeAgent === 'production' ? t.newProductionButton : t.newIdeaButton}
          </button>
        )}

        <div className="import-export-row">
          {(currentUser.role === 'admin' || currentUser.role === 'production_manager') && (
            <button className="import-export-button" onClick={() => importFileInputRef.current?.click()}>
              <span className="import-export-icon">{ICONS.upload}</span>
              {t.importButtonLabel}
            </button>
          )}
          {!isScreenplayWriter && (
          <button className="import-export-button" onClick={handleExportClick} disabled={!conceptId || isExportingProject}>
            <span className="import-export-icon">{ICONS.download}</span>
            {isExportingProject ? t.exportingProjectLabel : t.exportButtonLabel}
          </button>
          )}
        </div>
        <input
          type="file"
          accept="application/json"
          ref={importFileInputRef}
          onChange={handleImportFileSelected}
          style={{ display: 'none' }}
        />

        <div className="sidebar-lang-toggle">
          <select
            className="lang-select"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="en">English</option>
            <option value="or">ଓଡ଼ିଆ (Odia)</option>
          </select>
        </div>

        <div className="sidebar-section">
          <h4 className="sidebar-section-title">{t.agentsSectionTitle}</h4>
          <div className="agent-list">
            {currentUser.role === 'admin' && (
              <button
                className={activeAgent === 'masterList' ? 'agent-header active' : 'agent-header'}
                onClick={() => { setActiveAgent('masterList'); setIsSidebarOpen(false); loadMasterProjectList() }}
              >
                <span className="agent-expand-icon">▸</span>
                {t.masterProjectListLabel}
              </button>
            )}
            {hasStoryAccess && (
              <button
                className={activeAgent === 'story' ? 'agent-header active' : 'agent-header'}
                onClick={() => { setActiveAgent('story'); setIsSidebarOpen(false) }}
              >
                <span className={activeAgent === 'story' ? 'agent-expand-icon expanded' : 'agent-expand-icon'}>▸</span>
                {t.storyAgentLabel}
              </button>
            )}
            {activeAgent === 'story' && hasStoryAccess && (
              <div className="stage-progress agent-substages">
                <button className={`stage-progress-item stage-${stageIdea}${shownMovieStage === 'idea' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-idea')}>
                  <span className="stage-progress-dot" />
                  {t.stageIdeaLabel}
                </button>
                <button className={`stage-progress-item stage-${stageSynopsis}${shownMovieStage === 'synopsis' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-synopsis')}>
                  <span className="stage-progress-dot" />
                  {t.stageSynopsisLabel}
                </button>
                <button className={`stage-progress-item stage-${stageThreeAct}${shownMovieStage === 'threeact' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-threeact')}>
                  <span className="stage-progress-dot" />
                  {t.stageThreeActLabel}
                </button>
                <button className={`stage-progress-item stage-${stageSceneList}${shownMovieStage === 'scenelist' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-scenelist')}>
                  <span className="stage-progress-dot" />
                  {t.stageSceneListLabel}
                </button>
                <button className={`stage-progress-item stage-${stageScreenplay}${shownMovieStage === 'screenplay' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-screenplay')}>
                  <span className="stage-progress-dot" />
                  {t.stageScreenplayLabel}
                </button>
                <p className="stage-optional-label">{t.stageOptionalLabel}</p>
                <button className={`stage-progress-item is-optional stage-${stageCharacters}${shownMovieStage === 'characters' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-characters')}>
                  <span className="stage-progress-dot" />
                  {t.stageCharactersLabel}
                </button>
                <button className={`stage-progress-item is-optional stage-${stageBitSheet}${shownMovieStage === 'bitsheet' ? ' is-shown' : ''}`} onClick={() => handleStageClick('stage-bitsheet')}>
                  <span className="stage-progress-dot" />
                  {t.stageBitSheetLabel}
                </button>
              </div>
            )}

            {!isScreenplayWriter && (
            <button
              className={activeAgent === 'production' ? 'agent-header active' : 'agent-header'}
              onClick={() => { setActiveAgent('production'); setIsSidebarOpen(false) }}
            >
              <span className={activeAgent === 'production' ? 'agent-expand-icon expanded' : 'agent-expand-icon'}>▸</span>
              {t.productionAgentLabel}
            </button>
            )}
            {activeAgent === 'production' && !isScreenplayWriter && (
              <div className="production-main-nav">
                <button className={`production-main-nav-item stage-${stageBreakdown}`} onClick={() => handleStageClick('stage-breakdown')}>
                  <span className="production-main-nav-icon">{ICONS.pencil}</span>
                  {t.stageBreakdownLabel}
                </button>
                <button className="production-main-nav-item stage-upcoming" onClick={() => handleStageClick('stage-crew')}>
                  <span className="production-main-nav-icon">{ICONS.users}</span>
                  {t.stageCrewLabel}
                </button>
                <button className={`production-main-nav-item stage-${stageSchedule}`} onClick={() => handleStageClick('stage-schedule')}>
                  <span className="production-main-nav-icon">{ICONS.calendar}</span>
                  {t.stageScheduleLabel}
                </button>
                <button className="production-main-nav-item stage-upcoming" onClick={() => handleStageClick('stage-ad')}>
                  <span className="production-main-nav-icon">{ICONS.users}</span>
                  {t.stageAdLabel}
                </button>
                {currentUser.role === 'admin' && (
                  <button className="production-main-nav-item stage-upcoming" onClick={() => handleStageClick('stage-smart')}>
                    <span className="production-main-nav-icon">{ICONS.calendar}</span>
                    {t.stageSmartLabel}
                  </button>
                )}
                <button className="production-main-nav-item stage-upcoming" onClick={() => setIsClapboardOpen(true)}>
                  <span className="production-main-nav-icon">{ICONS.calendar}</span>
                  {t.stageClapboardLabel}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* the project list: the admin sees all, a "Production only" login and an Independent Writer see the ones they made */}
        {(currentUser.role === 'admin' || isProductionOnly || isIndependentWriter) && (
        <div className="sidebar-section">
          <h4 className="sidebar-section-title">{t.sidebarHistoryLabel}</h4>
          <p className="sidebar-section-note">{t.sidebarHistoryNote}</p>
          {projectHistory.filter((item) => (item.projectType ?? 'story') === activeAgent).length === 0 && !(conceptId && projectType === activeAgent) ? (
            <div className="sidebar-history-item">{sidebarProjectLabel}</div>
          ) : (
            projectHistory.filter((item) => (item.projectType ?? 'story') === activeAgent).map((item) => {
              const isActive = item.id === conceptId
              return (
                <div key={item.id} className={isActive ? 'sidebar-history-row active' : 'sidebar-history-row'}>
                  <button
                    className="sidebar-history-item"
                    onClick={() => openProjectEntry('film', item.id)}
                  >
                    {item.pinned && <span className="sidebar-history-pin-marker">{ICONS.pin}</span>}
                    {isActive ? sidebarProjectLabel : projectHistoryLabel(item)}
                  </button>
                  {currentUser?.role === 'admin' && <button className="sidebar-history-icon-button" onClick={() => openDraftsScreen('film', item.id)} title="Drafts of this project">📂</button>}
                  {isActive && (
                    <button
                      className="sidebar-history-icon-button"
                      onClick={handleRenameProjectClick}
                      title={t.renameIconTitle}
                    >
                      {ICONS.pencil}
                    </button>
                  )}
                  {!isScreenplayWriter && (
                  <button
                    className="sidebar-history-icon-button"
                    onClick={() => handlePinToggleClick(item)}
                    title={item.pinned ? t.unpinIconTitle : t.pinIconTitle}
                  >
                    {ICONS.pin}
                  </button>
                  )}
                  {(currentUser.role === 'admin' || isProductionOnly) && (
                    <button
                      className="sidebar-history-icon-button"
                      onClick={() => handleDeleteProjectClick(item)}
                      title={t.deleteIconTitle}
                    >
                      {ICONS.trash}
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>
        )}

      </aside>

      <main className="chat-viewport">
    <div className={`concept-page${activeAgent === 'story' ? ' movie-editor' : ''}`} id="stage-idea">
      {errorMessage && <div className="error-banner">{errorMessage}</div>}
      {currentUser && activeAgent === 'story' && <StartProgress backendUrl={BACKEND_URL} jobId={skipJobId} onDone={finishSkipStart} onRunningChange={setSkipRunning} />}
      {toastMessage && <div className="success-banner">{toastMessage}</div>}

      {activeAgent === 'masterList' && (
        <div className="three-act-structure" id="stage-master-list">
          <h2>{t.masterProjectListHeading}</h2>

          {selectedMasterProjectIds.size > 0 && (
            <button
              type="button"
              className="cancel-button master-list-bulk-delete-button"
              onClick={handleBulkDeleteMasterProjectsClick}
              disabled={isBulkDeletingProjects}
            >
              {isBulkDeletingProjects
                ? t.deletingSelectedProjectsButton
                : t.deleteSelectedProjectsButton(selectedMasterProjectIds.size)}
            </button>
          )}

          {isLoadingMasterList && <p className="sidebar-section-note">{t.loadingLabel}</p>}

          {!isLoadingMasterList && (
            <MasterProjectBoard
              projects={masterProjectList}
              isAdmin={currentUser.role === 'admin'}
              selectedIds={selectedMasterProjectIds}
              onToggle={toggleMasterProjectSelected}
              onOpen={handleOpenMasterProjectClick}
              onOpenDrafts={(project) => openDraftsScreen('film', project.id)}
              onRename={handleRenameMasterProjectClick}
              onDelete={handleDeleteMasterProjectClick}
              icons={ICONS}
              typeLabel={(project) => (project.projectType === 'production' ? t.productionAgentLabel : t.storyAgentLabel)}
            />
          )}
        </div>
      )}

      {activeAgent === 'story' && (
      <>
      {movieShows('idea') && !storylines && !(conceptId && projectType === 'story') && homeChoice === null && (
        <div className="empty-state"><HomeChoice onIdea={() => setHomeChoice('idea')} onDraft={() => setHomeChoice('draft')} /></div>
      )}
      {movieShows('idea') && !storylines && !(conceptId && projectType === 'story') && homeChoice === 'draft' && (
        <div className="empty-state">
          <DraftUpload backendUrl={BACKEND_URL} onBack={() => setHomeChoice(null)} onImportScreenplay={importPdfScreenplay} onStartStage={startFromDraft} onUseAsIdea={useDraftAsIdea} />
        </div>
      )}
      {movieShows('idea') && !storylines && !(conceptId && projectType === 'story') && homeChoice === 'idea' && (
        <div className="empty-state">
          {(
            <div className="format-picker">
              <h4 className="format-picker-title">{t.formatQuestion}</h4>
              <div className="format-picker-row">
                <label className="format-radio">
                  <input
                    type="radio"
                    name="format"
                    value="film"
                    checked={formatType === 'film'}
                    onChange={() => setFormatType('film')}
                  />
                  {t.filmOption}
                </label>
                <label className="format-radio">
                  <input
                    type="radio"
                    name="format"
                    value="series"
                    checked={formatType === 'series'}
                    onChange={() => setFormatType('series')}
                  />
                  {t.seriesOption}
                </label>
                <label className="format-radio">
                  <input
                    type="radio"
                    name="format"
                    value="vertical"
                    checked={formatType === 'vertical'}
                    onChange={() => {
                      setFormatType('vertical')
                      setEpisodeCount(60)
                      setEpisodeMinutes(1.5)
                    }}
                  />
                  {t.verticalDramaOption}
                </label>
              </div>

              {formatType === 'series' || formatType === 'vertical' ? (
                <div className="episode-fields">
                  <label>
                    {t.episodeCountLabel}
                    <input
                      type="number"
                      min="1"
                      value={episodeCount}
                      onChange={(e) => setEpisodeCount(e.target.value)}
                    />
                  </label>
                  <label>
                    {t.episodeMinutesLabel}
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={episodeMinutes}
                      onChange={(e) => setEpisodeMinutes(e.target.value)}
                    />
                  </label>
                </div>
              ) : (
                <div className="episode-fields">
                  <label>
                    {t.runtimeMinutesLabel}
                    <input
                      type="number"
                      min="1"
                      value={runtimeMinutes}
                      onChange={(e) => setRuntimeMinutes(e.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {startStage === 'idea' && !concept && <h1 className="empty-state-greeting">{t.emptyGreeting}</h1>}

          <div className="start-stage-tabs">
            <span className="start-stage-label">{t.startStageLabel}</span>
            {['idea', 'synopsis', 'bitsheet', 'scenelist'].map((stage) => (
              <button
                key={stage}
                className={startStage === stage ? 'start-stage-tab active' : 'start-stage-tab'}
                onClick={() => setStartStage(stage)}
              >
                {stage === 'idea'
                  ? t.startStageIdea
                  : stage === 'synopsis'
                    ? t.startStageSynopsis
                    : stage === 'bitsheet'
                      ? t.startStageBitSheet
                      : t.startStageSceneList}
              </button>
            ))}
          </div>

          {startStage === 'idea' ? (
            <div className="skip-ahead-form">
              <div className="skip-ahead-textarea-wrap">
                <textarea
                  className="skip-ahead-textarea"
                  value={concept}
                  onChange={(e) => setConcept(e.target.value)}
                  placeholder={t.skipPastePlaceholderIdea}
                />
                <MicButton
                  t={t}
                  dictationLanguage={dictationLanguage}
                  onDictationLanguageChange={handleDictationLanguageChange}
                  wrapClassName="skip-ahead-mic-wrap"
                  className="skip-ahead-mic"
                  title={t.micButtonTitle}
                  listeningTitle={t.micButtonListeningTitle}
                  onResult={(text) => setConcept((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))}
                />
              </div>
              <PdfUploadButton backendUrl={BACKEND_URL} text={concept} onText={setConcept} />
              <div className="skip-ahead-controls">
                <button
                  className="choose-button"
                  onClick={handleGenerateClick}
                  disabled={isLoading || !concept.trim()}
                >
                  {isLoading ? t.skipContinueButtonLoading : t.generateIdeaButton}
                </button>
              </div>
            </div>
          ) : (
            <div className="skip-ahead-form">
              <div className="skip-ahead-textarea-wrap">
                <textarea
                  className="skip-ahead-textarea"
                  value={skipPastedText}
                  onChange={(e) => setSkipPastedText(e.target.value)}
                  placeholder={
                    startStage === 'synopsis'
                      ? t.skipPastePlaceholderSynopsis
                      : startStage === 'bitsheet'
                        ? t.skipPastePlaceholderBitSheet
                        : t.skipPastePlaceholderSceneList
                  }
                />
                <MicButton
                  t={t}
                  dictationLanguage={dictationLanguage}
                  onDictationLanguageChange={handleDictationLanguageChange}
                  wrapClassName="skip-ahead-mic-wrap"
                  className="skip-ahead-mic"
                  title={t.micButtonTitle}
                  listeningTitle={t.micButtonListeningTitle}
                  onResult={(text) => setSkipPastedText((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text))}
                />
              </div>
              <PdfUploadButton backendUrl={BACKEND_URL} text={skipPastedText} onText={setSkipPastedText} onImportScreenplay={importPdfScreenplay} />
              <div className="skip-ahead-controls">
                {formatType !== 'film' && <span className="skip-ahead-runtime-label">Paste all episodes in this one box. Start each one with a heading like “Episode 1”, “Episode 2”…</span>}
                <button
                  className="choose-button"
                  onClick={handleSkipAheadSubmit}
                  disabled={isSkippingAhead || skipRunning || !skipPastedText.trim()}
                >
                  {isSkippingAhead || skipRunning ? t.skipContinueButtonLoading : t.skipContinueButton}
                </button>
              </div>
              <p className="skip-ahead-quota-note">{t.skipQuotaNote}</p>
            </div>
          )}
        </div>
      )}

      {movieShows('idea') && projectType === 'story' && (concept || storylines?.length > 0) && (
        <div className="ai-bubble">
          <p>{t.instruction}</p>
        </div>
      )}

      {movieShows('idea') && storylines?.length > 0 && (pendingStoryline || !pitchDeck) && (
        <div className="concept-result">
          <strong>{t.storylineSuggestions}</strong>
          <div className="storyline-options-row">
            {storylines.map((storyline, index) => {
              const isChosen = pendingStoryline === storyline
              const isDimmed = pendingStoryline && !isChosen

              return (
                <div key={index} className={`storyline-card${isChosen ? ' locked' : ''}${isDimmed ? ' dimmed' : ''}`}>
                  <span className="storyline-option-label">{t.optionLabel(index + 1)}</span>
                  <h3>{storyline.title[language]}</h3>
                  <p><em>{storyline.logline[language]}</em></p>
                  <p>{storyline.summary[language]}</p>
                  {isChosen ? (
                    <span className="locked-badge">✓ {t.lockedBadgeLabel}</span>
                  ) : (
                    <button
                      className="choose-button"
                      onClick={() => handleChooseClick(storyline)}
                      disabled={!!pendingStoryline}
                    >
                      {t.chooseThisOne}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {movieShows('synopsis') && isGeneratingPitchDeck && (
        <div className="ai-bubble">
          <p>{t.buildingPitchDeck}</p>
          <AnalyzingProgressBar active={isGeneratingPitchDeck} label={t.buildingPitchDeck} estimatedSeconds={30} />
        </div>
      )}
      </>
      )}

      {activeAgent === 'story' && (
      <>
      {movieShows('synopsis') && pitchDeck && (
        <div className="pitch-deck" id="stage-synopsis">
          <span className="format-badge">{formatBadgeText(pitchDeck.format, t)}</span>
          {currentUser?.role === 'admin' && (
            <FormatEditor
              t={t}
              format={pitchDeck.format}
              projectTitle={projectTitle || pitchDeck.title.en}
              stages={[
                { key: 'structure', label: t.formatReplanStructure, available: !!threeActStructure },
                { key: 'bitsheet', label: t.formatReplanBitSheet, available: !!bitSheet },
                { key: 'scenelist', label: t.formatReplanSceneList, available: !!sceneList },
              ]}
              onSave={handleChangeFormat}
              onReplan={handleReplanForFormat}
            />
          )}
          <h2>{pitchDeck.title[language]}</h2>
          <p className="pitch-deck-logline"><em>{pitchDeck.logline[language]}</em></p>

          {pitchDeck.storyPages && pitchDeck.storyPages.length > 0 && (
            <div className="pitch-deck-story">
              <h4>{t.storyHeading}</h4>
              {pitchDeck.storyPages.map((page, index) => (
                <p key={index}>{page[language]}</p>
              ))}
            </div>
          )}

          <h4>{t.premise}</h4>
          <p>{pitchDeck.premise[language]}</p>

          <h4>{t.toneGenre}</h4>
          <p>{pitchDeck.toneGenre[language]}</p>

          <h4>{t.targetAudience}</h4>
          <p>{pitchDeck.targetAudience[language]}</p>

          {pitchDeck.highlights && pitchDeck.highlights.length > 0 && (
            <div className="pitch-deck-highlights">
              <h4>{t.highlightsHeading}</h4>
              <ul>
                {pitchDeck.highlights.map((highlight, index) => (
                  <li key={index}>{highlight[language]}</li>
                ))}
              </ul>
            </div>
          )}

          {pitchDeck.sponsorshipAngle && (
            <>
              <h4>{t.sponsorshipAngleHeading}</h4>
              <p>{pitchDeck.sponsorshipAngle[language]}</p>
            </>
          )}

          {pitchDeck.majorCharacters && pitchDeck.majorCharacters.length > 0 && (
            <div className="major-characters">
              <h4>{t.majorCharactersHeading}</h4>
              {pitchDeck.majorCharacters.map((character, index) => (
                <div key={index} className="character-card">
                  <strong>{character.name}</strong>
                  <p className="character-role"><em>{character.role[language]}</em></p>
                  <p><strong>{t.emotionalCoreLabel}:</strong> {character.emotionalCore[language]}</p>
                  <p><strong>{t.conflictLabel}:</strong> {character.conflict[language]}</p>
                </div>
              ))}
            </div>
          )}

          {pitchDeck.episodes && (
            <div className="episode-breakdown">
              <h4>{t.episodeBreakdown}</h4>
              {pitchDeck.episodes.map((episode, index) => (
                <div key={index} className="episode-card">
                  <strong>{t.episodeLabel} {index + 1}: {episode.title[language]}</strong>
                  <p>{episode.synopsis[language]}</p>
                  {episode.hook && (
                    <p className="episode-hook"><strong>{t.hookLabel}:</strong> {episode.hook[language]}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {pitchDeck.previousFeedback && (
            <p className="feedback-note">
              <strong>{t.changesRequestedBadge}</strong> "{pitchDeck.previousFeedback}"
            </p>
          )}

          <div className="approval-section">
            {pitchDeck.status === 'approved' ? (
              <span className="approved-badge">{t.approvedBadge}</span>
            ) : (
              <>
                <div className="approval-buttons">
                  <button className="approve-button" onClick={handleApproveClick} disabled={isApproving}>
                    {t.approveButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => setShowFeedbackForm(!showFeedbackForm)}
                  >
                    {t.requestChangesButton}
                  </button>
                </div>

                {showFeedbackForm && (
                  <div className="feedback-form">
                    <MicTextarea
                      className="feedback-textarea"
                      value={feedbackText}
                      onChange={(e) => setFeedbackText(e.target.value)}
                      placeholder={t.feedbackPlaceholder}
                    />
                    <button
                      className="choose-button"
                      onClick={handleSubmitFeedbackClick}
                      disabled={isSubmittingFeedback || !feedbackText.trim()}
                    >
                      {isSubmittingFeedback ? t.submittingFeedback : t.submitFeedback}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {pitchDeck.status === 'approved' && !characterSheet && (
            <p className="pitch-deck-download-hint">{t.pitchDeckDownloadHint}</p>
          )}

          {pitchDeck.status === 'approved' && characterSheet && (
            <DownloadChoiceButton
              t={t}
              label={t.exportAsPdf}
              className="export-button"
              pdfUrl={`${BACKEND_URL}/api/pitch-deck/${pitchDeck.id}/export?lang=${language}`}
              excelUrl={`${BACKEND_URL}/api/pitch-deck/${pitchDeck.id}/export-ppt?lang=${language}`}
              pdfLabel={t.downloadFormatPdf}
              excelLabel={t.downloadFormatPpt}
            />
          )}
        </div>
      )}

      {movieShows('characters') && pitchDeck && pitchDeck.status === 'approved' && !characterSheet && (
        <button
          className="choose-button generate-structure-button"
          onClick={handleGenerateCharacterSheetClick}
          disabled={isGeneratingCharacterSheet}
        >
          {isGeneratingCharacterSheet ? t.generatingCharacterSheetLabel : t.generateCharacterSheetButton}
        </button>
      )}
      <AnalyzingProgressBar active={isGeneratingCharacterSheet} label={t.generatingCharacterSheetLabel} estimatedSeconds={30} />

      {movieShows('characters') && characterSheet && (
        <div className="three-act-structure" id="stage-characters">
          <h2>{t.characterSheetHeading}</h2>

          <div className="character-sheet-list">
            {characterSheet.characters.map((character, index) => (
              <div key={index} className="character-sheet-card">
                <div className="character-sheet-card-header">
                  <strong>{character.name}</strong>
                  <span className={`archetype-badge archetype-${character.archetype}`}>
                    {t.archetypeLabels[character.archetype] ?? character.archetype}
                  </span>
                </div>
                <p className="character-role"><em>{character.role[language]}</em></p>
                {character.archetypeNote?.[language] && (
                  <p className="character-archetype-note">{character.archetypeNote[language]}</p>
                )}
                <p><strong>{t.wantLabel}:</strong> {character.want[language]}</p>
                <p><strong>{t.needLabel}:</strong> {character.need[language]}</p>
                <p><strong>{t.flawLabel}:</strong> {character.flaw[language]}</p>
                {character.virtues?.length > 0 && (
                  <p><strong>{t.virtuesLabel}:</strong> {character.virtues.map((v) => v[language]).join(', ')}</p>
                )}
                <p><strong>{t.innerConflictLabel}:</strong> {character.innerConflict[language]}</p>
                <p><strong>{t.outerConflictLabel}:</strong> {character.outerConflict[language]}</p>
                <p><strong>{t.arcLabel}:</strong> {character.arc[language]}</p>
                <p><strong>{t.introductionBeatLabel}:</strong> {character.introductionBeat[language]}</p>
                {character.heroLogline?.[language] && (
                  <p><strong>{t.heroLoglineLabel}:</strong> {character.heroLogline[language]}</p>
                )}
              </div>
            ))}
          </div>

          {characterSheet.previousFeedback && (
            <p className="feedback-note">
              <strong>{t.changesRequestedBadge}</strong> "{characterSheet.previousFeedback}"
            </p>
          )}

          {characterSheet.id && <CastingPanel key={characterSheet.id} t={t} backendUrl={BACKEND_URL} sheet={characterSheet} />}

          <div className="approval-section">
            {characterSheet.status === 'approved' ? (
              <span className="approved-badge">{t.characterSheetApprovedBadge}</span>
            ) : (
              <>
                <div className="approval-buttons">
                  <button
                    className="approve-button"
                    onClick={handleApproveCharacterSheetClick}
                    disabled={isApprovingCharacterSheet}
                  >
                    {t.approveCharacterSheetButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => setShowCharacterSheetFeedbackForm(!showCharacterSheetFeedbackForm)}
                  >
                    {t.requestChangesButton}
                  </button>
                </div>

                {showCharacterSheetFeedbackForm && (
                  <div className="feedback-form">
                    <MicTextarea
                      className="feedback-textarea"
                      value={characterSheetFeedbackText}
                      onChange={(e) => setCharacterSheetFeedbackText(e.target.value)}
                      placeholder={t.characterSheetFeedbackPlaceholder}
                    />
                    <button
                      className="choose-button"
                      onClick={handleSubmitCharacterSheetFeedbackClick}
                      disabled={isSubmittingCharacterSheetFeedback || !characterSheetFeedbackText.trim()}
                    >
                      {isSubmittingCharacterSheetFeedback ? t.submittingFeedback : t.submitFeedback}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {movieShows('threeact') && pitchDeck && pitchDeck.status === 'approved' && !threeActStructure && (
        <button
          className="choose-button generate-structure-button"
          onClick={handleGenerateStructureClick}
          disabled={isGeneratingStructure}
        >
          {isGeneratingStructure ? t.generatingThreeAct : t.generateThreeAct}
        </button>
      )}
      <AnalyzingProgressBar active={isGeneratingStructure} label={t.generatingThreeAct} estimatedSeconds={30} />

      {movieShows('threeact') && threeActStructure && (
        <div className="three-act-structure">
          <h2>{t.threeActHeading}</h2>

          {threeActStructure.structureModel && (
            <p className="controlling-idea">
              <strong>{t.structureModelLabel}</strong> {t.structureModelNames[threeActStructure.structureModel] ?? threeActStructure.structureModel}
              {threeActStructure.structureReason ? ` — ${threeActStructure.structureReason}` : ''}
            </p>
          )}
          {threeActStructure.controllingIdea && (
            <p className="controlling-idea">
              <strong>{t.controllingIdeaLabel}</strong> {threeActStructure.controllingIdea[language]}
            </p>
          )}

          <ActBlocks content={threeActStructure} t={t} language={language} />

          <EpisodeStructures
            episodeStructures={threeActStructure.episodeStructures}
            episodes={pitchDeck?.episodes}
            t={t}
            language={language}
          />

          {threeActStructure.previousFeedback && (
            <p className="feedback-note">
              <strong>{t.changesRequestedBadge}</strong> "{threeActStructure.previousFeedback}"
            </p>
          )}

          <div className="approval-section">
            {threeActStructure.status === 'locked' ? (
              <span className="approved-badge">{t.lockedBadge}</span>
            ) : (
              <>
                <div className="approval-buttons">
                  <button
                    className="approve-button"
                    onClick={handleLockStructureClick}
                    disabled={isLockingStructure}
                  >
                    {t.lockButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => setShowStructureFeedbackForm(!showStructureFeedbackForm)}
                  >
                    {t.requestChangesButton}
                  </button>
                </div>

                {showStructureFeedbackForm && (
                  <div className="feedback-form">
                    <MicTextarea
                      className="feedback-textarea"
                      value={structureFeedbackText}
                      onChange={(e) => setStructureFeedbackText(e.target.value)}
                      placeholder={t.structureFeedbackPlaceholder}
                    />
                    <button
                      className="choose-button"
                      onClick={handleSubmitStructureFeedbackClick}
                      disabled={isSubmittingStructureFeedback || !structureFeedbackText.trim()}
                    >
                      {isSubmittingStructureFeedback ? t.submittingFeedback : t.submitFeedback}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {structureHistory.length > 1 && (
            <div className="version-history">
              <h4>{t.versionHistoryHeading}</h4>
              {structureHistory.map((version, index) => {
                const statusLabel =
                  version.status === 'locked'
                    ? t.statusLocked
                    : version.status === 'changes_requested'
                      ? t.statusChangesRequested
                      : t.statusPending
                const isExpanded = expandedVersionId === version.id

                return (
                  <div key={version.id} className="version-row">
                    <div className="version-row-header">
                      <span>{t.versionLabel} {index + 1} — {statusLabel}</span>
                      <button className="cancel-button" onClick={() => handleToggleVersionClick(version.id)}>
                        {isExpanded ? t.hideButton : t.viewButton}
                      </button>
                    </div>

                    {version.feedback && (
                      <p className="feedback-note">
                        <strong>{t.feedbackGivenLabel}</strong> "{version.feedback}"
                      </p>
                    )}

                    {isExpanded && expandedVersionContent && (
                      <div className="version-detail">
                        {expandedVersionContent.controllingIdea && (
                          <p className="controlling-idea">
                            <strong>{t.controllingIdeaLabel}</strong> {expandedVersionContent.controllingIdea[language]}
                          </p>
                        )}
                        <ActBlocks content={expandedVersionContent} t={t} language={language} />
                        <EpisodeStructures
                          episodeStructures={expandedVersionContent.episodeStructures}
                          episodes={pitchDeck?.episodes}
                          t={t}
                          language={language}
                        />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {movieShows('bitsheet') && threeActStructure && threeActStructure.status === 'locked' && !bitSheet && (
        <button
          className="choose-button generate-structure-button"
          onClick={handleGenerateBitSheetClick}
          disabled={isGeneratingBitSheet}
        >
          {isGeneratingBitSheet ? t.generatingBitSheet : t.generateBitSheet}
        </button>
      )}
      <AnalyzingProgressBar active={isGeneratingBitSheet} label={t.generatingBitSheet} estimatedSeconds={35} />

      {movieShows('bitsheet') && bitSheet && (
        <div className="three-act-structure" id="stage-bitsheet">
          <h2>{t.bitSheetHeading}</h2>

          <BitSheetView bitSheet={bitSheet} episodes={pitchDeck?.episodes} t={t} language={language} />

          {bitSheet.previousFeedback && (
            <p className="feedback-note">
              <strong>{t.changesRequestedBadge}</strong> "{bitSheet.previousFeedback}"
            </p>
          )}

          <div className="approval-section">
            {bitSheet.status === 'approved' ? (
              <span className="approved-badge">{t.bitSheetApprovedBadge}</span>
            ) : (
              <>
                <div className="approval-buttons">
                  <button
                    className="approve-button"
                    onClick={handleApproveBitSheetClick}
                    disabled={isApprovingBitSheet}
                  >
                    {t.approveBitSheetButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => setShowBitSheetFeedbackForm(!showBitSheetFeedbackForm)}
                  >
                    {t.requestChangesButton}
                  </button>
                </div>

                {showBitSheetFeedbackForm && (
                  <div className="feedback-form">
                    <MicTextarea
                      className="feedback-textarea"
                      value={bitSheetFeedbackText}
                      onChange={(e) => setBitSheetFeedbackText(e.target.value)}
                      placeholder={t.bitSheetFeedbackPlaceholder}
                    />
                    <button
                      className="choose-button"
                      onClick={handleSubmitBitSheetFeedbackClick}
                      disabled={isSubmittingBitSheetFeedback || !bitSheetFeedbackText.trim()}
                    >
                      {isSubmittingBitSheetFeedback ? t.submittingFeedback : t.submitFeedback}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {movieShows('scenelist') && threeActStructure && threeActStructure.status === 'locked' && !sceneList && (
        <button
          className="choose-button generate-structure-button"
          onClick={handleGenerateSceneListClick}
          disabled={isGeneratingSceneList}
        >
          {isGeneratingSceneList ? t.generatingSceneList : t.generateSceneList}
        </button>
      )}
      <AnalyzingProgressBar active={isGeneratingSceneList} label={t.generatingSceneList} estimatedSeconds={bitSheet?.status === 'approved' ? 35 : 75} />

      {(movieShows('scenelist') || movieShows('screenplay')) && sceneList && projectType === 'story' && (
        <div className="three-act-structure" id="stage-screenplay">
          <h2>{sceneList.status === 'approved' ? t.screenplayStageHeading : t.sceneListHeading}</h2>

          <MovieScreenplayWorkspace
            sceneList={sceneList}
            episodes={pitchDeck?.episodes}
            resume={isScreenplayWriter && writerResumeApplied ? writerResume : undefined}
            onProgress={isScreenplayWriter ? saveWriterProgress : undefined}
            onEpisodeChange={setViewedEpisode}
            deckId={pitchDeck?.id}
            projectCharacterNames={characterSheet?.characters?.map((c) => c.name)}
            onDeckChanged={(deck) => setPitchDeck(deck)}
            t={t}
            language={language}
            scriptTheme={scriptTheme}
            onChangeScriptTheme={changeScriptTheme}
            onSceneSaved={(key, scene) => setScreenplayScenesByKey((prev) => ({ ...prev, [key]: withSceneHistoryCounts(prev[key], scene) }))}
            onReloadScenes={() => loadScreenplayScenes(sceneList.id)}
            onSceneListChanged={applySceneListChange}
            screenplay={
              sceneList.status === 'approved'
                ? {
                    scenesByKey: screenplayScenesByKey,
                    generatingKey: generatingScreenplayKey,
                    feedbackFormKey: screenplayFeedbackFormKey,
                    feedbackTextByKey: screenplayFeedbackTextByKey,
                    submittingFeedbackKey: submittingScreenplayFeedbackKey,
                    dialogueLanguageByKey,
                    onDialogueLanguageChange: handleDialogueLanguageChange,
                    onWriteScene: handleWriteSceneClick,
                    onToggleFeedback: handleToggleScreenplayFeedback,
                    onFeedbackTextChange: handleScreenplayFeedbackTextChange,
                    onSubmitFeedback: handleSubmitScreenplayFeedback,
                  }
                : undefined
            }
          />

          {sceneList.status === 'approved' && currentUser?.role === 'admin' && (
            <EpisodeChangeReview sceneList={sceneList} episodeIndex={sceneList.episodeScenes ? viewedEpisode.index : null} t={t} />
          )}

          {sceneList.status === 'approved' &&
            (() => {
              const totalScenes = countScenesInList(sceneList)
              const draftedScenes = Object.keys(screenplayScenesByKey).length
              return totalScenes > 0 && draftedScenes < totalScenes ? (
                <p className="screenplay-progress">{t.screenplayProgressLabel(draftedScenes, totalScenes)}</p>
              ) : totalScenes > 0 ? (
                <>
                  {/* the "done" banner and sending the screenplay on belong to the END of the last episode only */}
                  {viewedEpisode.index >= viewedEpisode.count - 1 && (
                  <>
                  <p className="screenplay-complete-banner">{t.screenplayCompleteBanner}</p>
                  <div className="screenplay-send-options">
                    <p><strong>What next? Send this locked screenplay to:</strong></p>
                    <div className="approval-buttons">
                      {!isScreenplayWriter && (
                      <button type="button" className="choose-button" onClick={() => { setActiveAgent('production'); setIsSidebarOpen(false) }}>
                        🎬 Send to Production (real shoot)
                      </button>
                      )}
                      {currentUser?.role === 'admin' && (
                        <button type="button" className="choose-button" onClick={() => handleSendForAiProduction(sceneList.id)} disabled={isSendingToAiProduction}>
                          {isSendingToAiProduction ? 'Sending to AI Production…' : '🤖 Send for AI Production'}
                        </button>
                      )}
                    </div>
                    <p><small>AI Production starts with this screenplay locked. Adu then analyses it — the artists/characters, settings and environments, props — in the AI Movies section.</small></p>
                    {sendToAiProductionError && <p className="feedback-note">{sendToAiProductionError}</p>}
                  </div>
                  </>
                  )}
                </>
              ) : null
            })()}

          {sceneList.previousFeedback && (
            <p className="feedback-note">
              <strong>{t.changesRequestedBadge}</strong> "{sceneList.previousFeedback}"
            </p>
          )}

          <div className="approval-section">
            {sceneList.status === 'approved' ? (
              <span className="approved-badge">{t.sceneListApprovedBadge}</span>
            ) : (
              <>
                <div className="approval-buttons">
                  <button
                    className="approve-button"
                    onClick={handleApproveSceneListClick}
                    disabled={isApprovingSceneList}
                  >
                    {t.approveSceneListButton}
                  </button>
                  <button
                    className="cancel-button"
                    onClick={() => setShowSceneListFeedbackForm(!showSceneListFeedbackForm)}
                  >
                    {t.requestChangesButton}
                  </button>
                </div>

                {showSceneListFeedbackForm && (
                  <div className="feedback-form">
                    <MicTextarea
                      className="feedback-textarea"
                      value={sceneListFeedbackText}
                      onChange={(e) => setSceneListFeedbackText(e.target.value)}
                      placeholder={t.sceneListFeedbackPlaceholder}
                    />
                    <button
                      className="choose-button"
                      onClick={handleSubmitSceneListFeedbackClick}
                      disabled={isSubmittingSceneListFeedback || !sceneListFeedbackText.trim()}
                    >
                      {isSubmittingSceneListFeedback ? t.submittingFeedback : t.submitFeedback}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
      </>
      )}

      {activeAgent === 'production' && (
        <div className="three-act-structure" id="stage-production">
          <h2>{t.productionHeading}</h2>

          {canReviewProduction && sceneList && (
            <DirectorOverviewPanel sceneListId={sceneList.id} t={t} BACKEND_URL={BACKEND_URL} />
          )}

          {!(sceneList && sceneList.status === 'approved') && !canAnalyzeScript && (
            <p className="sidebar-section-note">{t.waitingOnProductionManagerImportNotice}</p>
          )}

          {(currentUser?.role === 'production_manager' || currentUser?.role === 'admin') && conceptId && (!(sceneList && sceneList.status === 'approved') || sceneList.sourceText != null) && (
            <div className="skip-ahead-form production-upload-card">
              <h3>{t.productionUploadTitle}</h3>
              <p className="availability-form-intro">{t.productionUploadIntro}</p>
              <div className="format-picker">
                <h4 className="format-picker-title">{t.formatQuestion}</h4>
                <div className="format-picker-row">
                  <label className="format-radio">
                    <input type="radio" name="production-upload-format" value="film" checked={formatType === 'film'} onChange={() => setFormatType('film')} />
                    {t.filmOption}
                  </label>
                  <label className="format-radio">
                    <input type="radio" name="production-upload-format" value="series" checked={formatType === 'series'} onChange={() => setFormatType('series')} />
                    {t.seriesOption}
                  </label>
                </div>
                {formatType === 'series' ? (
                  <div className="episode-fields">
                    <label>{t.episodeCountLabel}<input type="number" min="1" value={episodeCount} onChange={(e) => setEpisodeCount(e.target.value)} /></label>
                    <label>{t.episodeMinutesLabel}<input type="number" min="1" value={episodeMinutes} onChange={(e) => setEpisodeMinutes(e.target.value)} /></label>
                  </div>
                ) : (
                  <div className="episode-fields">
                    <label>{t.runtimeMinutesLabel}<input type="number" min="1" value={runtimeMinutes} onChange={(e) => setRuntimeMinutes(e.target.value)} /></label>
                  </div>
                )}
              </div>
              <button className="import-export-button screenplay-file-button" onClick={() => productionUploadRef.current?.click()} disabled={isUploadingProductionScreenplay}>
                <span className="import-export-icon">{ICONS.upload}</span>
                {isUploadingProductionScreenplay ? t.productionUploadWorking : t.productionUploadButton}
              </button>
              <input type="file" accept=".txt,.md,.fountain,.pdf,.docx,.doc,.xlsx,.fdx,.scrite" ref={productionUploadRef} onChange={handleProductionScreenplayFile} style={{ display: 'none' }} />
              <p className="screenplay-file-formats-note">{t.productionUploadFormats}</p>
              <AnalyzingProgressBar active={isUploadingProductionScreenplay} label={t.productionUploadWorking} estimatedSeconds={60} />
            </div>
          )}

          {canAnalyzeScript && sceneList && sceneList.status === 'approved' && !showNewProductionImport && (
            <button className="import-export-button" onClick={() => setShowNewProductionImport(true)}>
              <span className="import-export-icon">{ICONS.upload}</span>
              Start a NEW production project from a screenplay file
            </button>
          )}

          {canAnalyzeScript && (!(sceneList && sceneList.status === 'approved') || showNewProductionImport) && (
            <div className="skip-ahead-form">
              {sceneList && sceneList.status === 'approved' && <p className="feedback-note">This makes a separate new project; the one you have open stays as it is.</p>}
              <p className="availability-form-intro">{t.importScreenplayIntro}</p>

              <div className="format-picker">
                <h4 className="format-picker-title">{t.formatQuestion}</h4>
                <div className="format-picker-row">
                  <label className="format-radio">
                    <input
                      type="radio"
                      name="import-format"
                      value="film"
                      checked={formatType === 'film'}
                      onChange={() => setFormatType('film')}
                    />
                    {t.filmOption}
                  </label>
                  <label className="format-radio">
                    <input
                      type="radio"
                      name="import-format"
                      value="series"
                      checked={formatType === 'series'}
                      onChange={() => setFormatType('series')}
                    />
                    {t.seriesOption}
                  </label>
                </div>

                {formatType === 'series' ? (
                  <div className="episode-fields">
                    <label>
                      {t.episodeCountLabel}
                      <input
                        type="number"
                        min="1"
                        value={episodeCount}
                        onChange={(e) => setEpisodeCount(e.target.value)}
                      />
                    </label>
                    <label>
                      {t.episodeMinutesLabel}
                      <input
                        type="number"
                        min="1"
                        value={episodeMinutes}
                        onChange={(e) => setEpisodeMinutes(e.target.value)}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="episode-fields">
                    <label>
                      {t.runtimeMinutesLabel}
                      <input
                        type="number"
                        min="1"
                        value={runtimeMinutes}
                        onChange={(e) => setRuntimeMinutes(e.target.value)}
                      />
                    </label>
                  </div>
                )}
              </div>

              <button
                className="import-export-button screenplay-file-button"
                onClick={() => screenplayFileInputRef.current?.click()}
                disabled={isImportingScreenplayFile}
              >
                <span className="import-export-icon">{ICONS.upload}</span>
                {isImportingScreenplayFile ? t.importingScreenplayLabel : t.uploadScreenplayFileButton}
              </button>
              <input
                type="file"
                accept=".txt,.fountain,.pdf,.docx,.doc,.xlsx,.fdx,.scrite"
                ref={screenplayFileInputRef}
                onChange={handleImportScreenplayFileSelected}
                style={{ display: 'none' }}
              />
              <p className="screenplay-file-formats-note">{t.screenplayFileFormatsNote}</p>

              <p className="availability-form-intro">{t.importScreenplayOrPaste}</p>
              <MicTextarea
                className="skip-ahead-textarea"
                value={importScreenplayText}
                onChange={(e) => setImportScreenplayText(e.target.value)}
                placeholder={t.importScreenplayPlaceholder}
              />
              <div className="skip-ahead-controls">
                <button
                  className="choose-button"
                  onClick={handleImportScreenplayClick}
                  disabled={isImportingScreenplay || !importScreenplayText.trim()}
                >
                  {isImportingScreenplay ? t.importingScreenplayLabel : t.importScreenplayButton}
                </button>
              </div>
              <AnalyzingProgressBar active={isImportingScreenplay || isImportingScreenplayFile} label={t.importingScreenplayLabel} estimatedSeconds={40} />
            </div>
          )}

          {sceneList && sceneList.status === 'approved' && sceneList.sourceText != null && canAnalyzeScript && (
            <div className="reimport-screenplay-panel">
              {!showReimportForm ? (
                <button className="import-export-button" onClick={() => setShowReimportForm(true)}>
                  {t.reimportScreenplayButton}
                </button>
              ) : (
                <div className="skip-ahead-form">
                  <p className="availability-form-intro">{t.reimportScreenplayIntro}</p>

                  <div className="format-picker">
                    <h4 className="format-picker-title">{t.formatQuestion}</h4>
                    <div className="format-picker-row">
                      <label className="format-radio">
                        <input
                          type="radio"
                          name="reimport-format"
                          value="film"
                          checked={formatType === 'film'}
                          onChange={() => setFormatType('film')}
                        />
                        {t.filmOption}
                      </label>
                      <label className="format-radio">
                        <input
                          type="radio"
                          name="reimport-format"
                          value="series"
                          checked={formatType === 'series'}
                          onChange={() => setFormatType('series')}
                        />
                        {t.seriesOption}
                      </label>
                    </div>

                    {formatType === 'series' ? (
                      <div className="episode-fields">
                        <label>
                          {t.episodeCountLabel}
                          <input type="number" min="1" value={episodeCount} onChange={(e) => setEpisodeCount(e.target.value)} />
                        </label>
                        <label>
                          {t.episodeMinutesLabel}
                          <input type="number" min="1" value={episodeMinutes} onChange={(e) => setEpisodeMinutes(e.target.value)} />
                        </label>
                      </div>
                    ) : (
                      <div className="episode-fields">
                        <label>
                          {t.runtimeMinutesLabel}
                          <input type="number" min="1" value={runtimeMinutes} onChange={(e) => setRuntimeMinutes(e.target.value)} />
                        </label>
                      </div>
                    )}
                  </div>

                  <button
                    className="import-export-button screenplay-file-button"
                    onClick={() => reimportScreenplayFileInputRef.current?.click()}
                    disabled={isReimportingScreenplay}
                  >
                    <span className="import-export-icon">{ICONS.upload}</span>
                    {isReimportingScreenplay ? t.reimportingScreenplayLabel : t.uploadScreenplayFileButton}
                  </button>
                  <input
                    type="file"
                    accept=".txt,.fountain,.pdf,.docx,.doc,.fdx,.scrite"
                    ref={reimportScreenplayFileInputRef}
                    onChange={handleReimportScreenplayFileSelected}
                    style={{ display: 'none' }}
                  />
                  <p className="screenplay-file-formats-note">{t.screenplayFileFormatsNote}</p>
                  <p className="availability-form-intro">{t.importScreenplayOrPaste}</p>
                  <MicTextarea
                    className="skip-ahead-textarea"
                    value={reimportScreenplayText}
                    onChange={(e) => setReimportScreenplayText(e.target.value)}
                    placeholder={t.importScreenplayPlaceholder}
                  />
                  <div className="skip-ahead-controls">
                    <button
                      className="choose-button"
                      onClick={handleReimportScreenplayClick}
                      disabled={isReimportingScreenplay || !reimportScreenplayText.trim()}
                    >
                      {isReimportingScreenplay ? t.reimportingScreenplayLabel : t.confirmReimportScreenplayButton}
                    </button>
                    <button
                      className="cancel-button"
                      onClick={() => { setShowReimportForm(false); setReimportScreenplayText('') }}
                      disabled={isReimportingScreenplay}
                    >
                      {t.cancelEditButton}
                    </button>
                  </div>
                  <AnalyzingProgressBar active={isReimportingScreenplay} label={t.reimportingScreenplayLabel} estimatedSeconds={40} />
                </div>
              )}

              {reimportResult && (
                <div className="reimport-changes-summary">
                  <p><strong>{t.reimportChangesHeading}</strong></p>
                  {reimportResult.changes.addedScenes.length > 0 && (
                    <p>{t.reimportAddedScenesLabel}: {reimportResult.changes.addedScenes.join(', ')}</p>
                  )}
                  {reimportResult.changes.removedScenes.length > 0 && (
                    <p>{t.reimportRemovedScenesLabel}: {reimportResult.changes.removedScenes.join(', ')}</p>
                  )}
                  {reimportResult.changes.addedCharacters.length > 0 && (
                    <p>{t.reimportAddedCharactersLabel}: {reimportResult.changes.addedCharacters.join(', ')}</p>
                  )}
                  {reimportResult.changes.removedCharacters.length > 0 && (
                    <p className="feedback-note">{t.reimportRemovedCharactersLabel}: {reimportResult.changes.removedCharacters.join(', ')}</p>
                  )}
                  {reimportResult.changes.addedLocations.length > 0 && (
                    <p>{t.reimportAddedLocationsLabel}: {reimportResult.changes.addedLocations.join(', ')}</p>
                  )}
                  {reimportResult.changes.removedLocations.length > 0 && (
                    <p className="feedback-note">{t.reimportRemovedLocationsLabel}: {reimportResult.changes.removedLocations.join(', ')}</p>
                  )}
                  {reimportResult.shootScheduleMayNeedRegeneration && (
                    <p className="feedback-note">{t.reimportShootScheduleWarning}</p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeAgent === 'production' && sceneList && sceneList.status === 'approved' && (
        <div className="three-act-structure" id="stage-breakdown">
          <MovieBreakdownFreshnessNote sceneListId={sceneList.id} t={t} />
          {!isScreenplayWriter && (
            <SyncProduction
              backendUrl={BACKEND_URL}
              sceneListId={sceneList.id}
              onDone={async () => {
                const response = await fetch(`${BACKEND_URL}/api/concepts/${conceptId}/full`)
                if (!response.ok) return
                const data = await response.json()
                setScriptBreakdown(data.scriptBreakdown)
                setShootSchedule(data.shootSchedule)
                loadCrewMembers(sceneList.id)
              }}
            />
          )}
          {canEditProduction && !isScreenplayWriter && <PacketPrep backendUrl={BACKEND_URL} sceneListId={sceneList.id} language={language} />}
          <h2>{t.scriptBreakdownHeading}</h2>

          {scriptBreakdown?.autoBackfillStatus === 'in_progress' && (
            <p className="auto-backfill-banner">{t.autoBackfillInProgressNote}</p>
          )}
          {(scriptBreakdown?.autoBackfillStatus === 'available' || scriptBreakdown?.autoBackfillStatus === 'failed_last_time') && (
            <p className="auto-backfill-banner">
              {scriptBreakdown.autoBackfillStatus === 'failed_last_time'
                ? 'The last update of cast tiers and episode numbers did not work. '
                : 'Cast tiers and episode numbers are missing from this breakdown. Nothing is filled in until you ask. '}
              <button type="button" onClick={startScriptBreakdownBackfill}>Fill in with AI</button>
            </p>
          )}
          {scriptBreakdown?.autoBackfillStatus === 'retrying_after_failure' && (
            <p className="auto-backfill-banner retry">{t.autoBackfillRetryingNote}</p>
          )}

          {!scriptBreakdown && (
            <>
              <button
                className="choose-button generate-structure-button"
                onClick={handleGenerateBreakdownClick}
                disabled={isGeneratingBreakdown}
              >
                {isGeneratingBreakdown ? t.generatingBreakdownLabel : t.generateBreakdownButton}
              </button>
              {isGeneratingBreakdown && (
                <button className="cancel-button" onClick={handleCancelBreakdownPollClick}>
                  {t.cancelBreakdownButton}
                </button>
              )}
              <AnalyzingProgressBar active={isGeneratingBreakdown} label={t.generatingBreakdownLabel} estimatedSeconds={45} />
            </>
          )}

          {scriptBreakdown && (
            <>
              <div className="ad-sheet-panel">
                {canEditProduction && Boolean(sceneList.episodeScenes) && (
                  <button
                    className="breakdown-action-button"
                    onClick={handleClassifyEpisodeNumbersClick}
                    disabled={isClassifyingEpisodeNumbers}
                    title={t.classifyEpisodeNumbersHint}
                  >
                    {isClassifyingEpisodeNumbers ? t.classifyingEpisodeNumbersLabel : t.classifyEpisodeNumbersButton}
                  </button>
                )}
                <AnalyzingProgressBar active={isClassifyingEpisodeNumbers} label={t.classifyingEpisodeNumbersLabel} estimatedSeconds={30} />
                {canEditProduction && (
                  <button
                    className="breakdown-action-button"
                    onClick={handleGenerateAdSheetClick}
                    disabled={isGeneratingAdSheet}
                  >
                    {isGeneratingAdSheet ? t.generatingAdSheetLabel : t.generateAdSheetButton}
                  </button>
                )}
                {isGeneratingAdSheet && (
                  <button className="cancel-button" onClick={handleCancelBreakdownPollClick}>
                    {t.cancelBreakdownButton}
                  </button>
                )}
                <AnalyzingProgressBar active={isGeneratingAdSheet} label={t.generatingAdSheetLabel} estimatedSeconds={30} />
                {isGeneratingAdSheet && adSheetProgress && <p className="sidebar-section-note">{adSheetProgress}</p>}
                {scriptBreakdown.adSheet && (
                  <DownloadChoiceButton
                    t={t}
                    label={t.downloadAdSheetLabel}
                    pdfUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export-ad-sheet?lang=${language}`}
                    excelUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export-ad-sheet-excel?lang=${language}`}
                  />
                )}
              </div>

              {renderBreakdownCategory('artistList', 'artistListHeading')}
              {renderBreakdownCategory('locationList', 'locationListHeading')}
              {renderBreakdownCategory('costumes', 'costumesHeading')}

              <div className="breakdown-merged-group">
                <div className="breakdown-merged-group-header">
                  <h4>{t.propsAndArtHeading}</h4>
                  <DownloadChoiceButton
                    t={t}
                    label={t.downloadLabel}
                    pdfUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export?category=propsAndArt&lang=${language}`}
                    excelUrl={`${BACKEND_URL}/api/script-breakdown/${scriptBreakdown.id}/export-excel?category=propsAndArt&lang=${language}`}
                  />
                </div>
                {renderBreakdownCategory('props', 'propsHeading')}
                {renderBreakdownCategory('art', 'artHeading')}
              </div>

              {scriptBreakdown.previousFeedback && (
                <p className="feedback-note">
                  <strong>{t.changesRequestedBadge}</strong> "{scriptBreakdown.previousFeedback}"
                </p>
              )}

              {(canReviewProduction || scriptBreakdown.status === 'approved') && (
                <div className="approval-section">
                  {scriptBreakdown.status === 'approved' ? (
                    <span className="approved-badge">{t.breakdownApprovedBadge}</span>
                  ) : (
                    <>
                      <div className="approval-buttons">
                        <button
                          className="approve-button"
                          onClick={handleApproveBreakdownClick}
                          disabled={isApprovingBreakdown}
                        >
                          {t.approveBreakdownButton}
                        </button>
                        <button
                          className="cancel-button"
                          onClick={() => setShowBreakdownFeedbackForm(!showBreakdownFeedbackForm)}
                        >
                          {t.requestChangesButton}
                        </button>
                      </div>

                      {showBreakdownFeedbackForm && (
                        <div className="feedback-form">
                          <MicTextarea
                            className="feedback-textarea"
                            value={breakdownFeedbackText}
                            onChange={(e) => setBreakdownFeedbackText(e.target.value)}
                            placeholder={t.breakdownFeedbackPlaceholder}
                          />
                          <button
                            className="choose-button"
                            onClick={handleSubmitBreakdownFeedbackClick}
                            disabled={isSubmittingBreakdownFeedback || !breakdownFeedbackText.trim()}
                          >
                            {isSubmittingBreakdownFeedback ? t.submittingFeedback : t.submitFeedback}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeAgent === 'production' && sceneList && (
        <div className="three-act-structure" id="stage-crew">
          <h2>{t.crewHeading}</h2>
          <a
            className="breakdown-pdf-link"
            href={`${BACKEND_URL}/api/crew/export-excel?sceneListId=${sceneList.id}&lang=${language}`}
          >
            {t.downloadAllCrewExcelLabel}
          </a>

          <div className="crew-cast-group">
            <h3 className="crew-cast-group-heading">{t.crewGroupHeading}</h3>
            <CrewSection
              category="direction_team"
              heading={t.directionTeamHeading}
              members={crewMembers.filter((m) => m.category === 'direction_team')}
              characterOptions={null}
              onAdd={handleAddCrewMember}
              onUpdate={handleUpdateCrewMember}
              onDelete={handleDeleteCrewMember}
              isAdding={isAddingCrew}
              deletingId={crewDeletingId}
              updatingId={crewUpdatingId}
              t={t}
              BACKEND_URL={BACKEND_URL}
              canEdit={canEditProduction}
            />
            <CrewSection
              category="production_team"
              heading={t.productionTeamHeading}
              members={crewMembers.filter((m) => m.category === 'production_team')}
              characterOptions={null}
              onAdd={handleAddCrewMember}
              onUpdate={handleUpdateCrewMember}
              onDelete={handleDeleteCrewMember}
              isAdding={isAddingCrew}
              deletingId={crewDeletingId}
              updatingId={crewUpdatingId}
              t={t}
              BACKEND_URL={BACKEND_URL}
              canEdit={canEditProduction}
            />
            <CrewSection
              category="art_department"
              heading={t.artDepartmentHeading}
              members={crewMembers.filter((m) => m.category === 'art_department')}
              characterOptions={null}
              onAdd={handleAddCrewMember}
              onUpdate={handleUpdateCrewMember}
              onDelete={handleDeleteCrewMember}
              isAdding={isAddingCrew}
              deletingId={crewDeletingId}
              updatingId={crewUpdatingId}
              t={t}
              BACKEND_URL={BACKEND_URL}
              canEdit={canEditProduction}
            />
            <CrewSection
              category="costume_department"
              heading={t.costumeDepartmentHeading}
              members={crewMembers.filter((m) => m.category === 'costume_department')}
              characterOptions={null}
              onAdd={handleAddCrewMember}
              onUpdate={handleUpdateCrewMember}
              onDelete={handleDeleteCrewMember}
              isAdding={isAddingCrew}
              deletingId={crewDeletingId}
              updatingId={crewUpdatingId}
              t={t}
              BACKEND_URL={BACKEND_URL}
              canEdit={canEditProduction}
            />
            <CrewSection
              category="crew"
              heading={t.otherCrewHeading}
              members={crewMembers.filter((m) => m.category === 'crew')}
              characterOptions={null}
              onAdd={handleAddCrewMember}
              onUpdate={handleUpdateCrewMember}
              onDelete={handleDeleteCrewMember}
              isAdding={isAddingCrew}
              deletingId={crewDeletingId}
              updatingId={crewUpdatingId}
              t={t}
              BACKEND_URL={BACKEND_URL}
              canEdit={canEditProduction}
            />
          </div>
        </div>
      )}

      {activeAgent === 'production' && scriptBreakdown && (
        <div className="three-act-structure" id="stage-schedule">
          <h2>{t.shootScheduleHeading}</h2>

          {!shootSchedule && canEditProduction && (
            <div className="availability-form">
              <p className="availability-form-intro">{t.scheduleSetupIntro}</p>

              <div className="schedule-setup-row">
                <label className="schedule-setup-field">
                  {t.tentativeScheduleDateLabel}
                  <input
                    type="date"
                    className="schedule-setup-input"
                    value={scheduleStartDate}
                    onChange={(e) => setScheduleStartDate(e.target.value)}
                  />
                </label>
                <label className="schedule-setup-field">
                  {t.scheduleTargetDaysLabel}
                  <input
                    type="number"
                    min="1"
                    className="schedule-setup-input"
                    value={scheduleTargetDays}
                    onChange={(e) => setScheduleTargetDays(e.target.value)}
                  />
                </label>
              </div>

              <label className="schedule-setup-field schedule-setup-field-wide">
                {t.scheduleSpecialInstructionsLabel}
                <MicTextarea
                  className="skip-ahead-textarea"
                  value={scheduleSpecialInstructions}
                  onChange={(e) => setScheduleSpecialInstructions(e.target.value)}
                  placeholder={t.scheduleSpecialInstructionsPlaceholder}
                />
              </label>

              <p className="availability-form-intro">{t.availabilityFormIntro}</p>

              <h4>{t.characterAvailabilityHeading}</h4>
              {(characterSheet?.characters?.map((c) => c.name) ?? sceneList.characterNames ?? []).map((characterName) => {
                const entry = characterAvailability[characterName] ?? { availableDates: '', unknown: false }
                return (
                  <div key={characterName} className="availability-row">
                    <span className="availability-row-name">{characterName}</span>
                    <MicInput
                      className="availability-dates-input"
                      value={entry.availableDates}
                      disabled={entry.unknown}
                      placeholder={t.availableDatesPlaceholder}
                      onChange={(e) =>
                        setCharacterAvailability({
                          ...characterAvailability,
                          [characterName]: { ...entry, availableDates: e.target.value },
                        })
                      }
                    />
                    <label className="availability-unknown-label">
                      <input
                        type="checkbox"
                        checked={entry.unknown}
                        onChange={(e) =>
                          setCharacterAvailability({
                            ...characterAvailability,
                            [characterName]: { ...entry, unknown: e.target.checked },
                          })
                        }
                      />
                      {t.unknownEstimateLabel}
                    </label>
                  </div>
                )
              })}

              <h4>{t.locationAvailabilityHeading}</h4>
              {extractUniqueLocations(sceneList).map((location) => {
                const entry = locationAvailability[location.en] ?? { availableDates: '', unknown: false }
                return (
                  <div key={location.en} className="availability-row">
                    <span className="availability-row-name">{location[language]}</span>
                    <MicInput
                      className="availability-dates-input"
                      value={entry.availableDates}
                      disabled={entry.unknown}
                      placeholder={t.availableDatesPlaceholder}
                      onChange={(e) =>
                        setLocationAvailability({
                          ...locationAvailability,
                          [location.en]: { ...entry, availableDates: e.target.value },
                        })
                      }
                    />
                    <label className="availability-unknown-label">
                      <input
                        type="checkbox"
                        checked={entry.unknown}
                        onChange={(e) =>
                          setLocationAvailability({
                            ...locationAvailability,
                            [location.en]: { ...entry, unknown: e.target.checked },
                          })
                        }
                      />
                      {t.unknownEstimateLabel}
                    </label>
                  </div>
                )
              })}

              <button
                className="choose-button generate-structure-button"
                onClick={handleGenerateScheduleClick}
                disabled={isGeneratingSchedule}
              >
                {isGeneratingSchedule ? t.generatingScheduleLabel : t.generateScheduleButton}
              </button>
              <AnalyzingProgressBar active={isGeneratingSchedule} label={t.generatingScheduleLabel} estimatedSeconds={35} />
            </div>
          )}

          {!shootSchedule && !canEditProduction && (
            <p className="sidebar-section-note">{t.waitingOnProductionManagerNotice}</p>
          )}

          {shootSchedule && (
            <>
              {shootSchedule.conflicts?.length > 0 && (
                <div className="schedule-conflicts">
                  <h4>{t.conflictsHeading}</h4>
                  {shootSchedule.conflicts.map((conflict, index) => (
                    <p key={index} className="feedback-note">{conflict[language]}</p>
                  ))}
                </div>
              )}

              {shootSchedule.scheduleDays.length > 1 && (
                <button
                  className="breakdown-action-button breakdown-expand-all-button"
                  onClick={() => {
                    const allExpanded = shootSchedule.scheduleDays.every((day) => expandedScheduleDays[day.dayNumber])
                    setExpandedScheduleDays((prev) => {
                      const next = { ...prev }
                      shootSchedule.scheduleDays.forEach((day) => {
                        next[day.dayNumber] = !allExpanded
                      })
                      return next
                    })
                  }}
                >
                  {shootSchedule.scheduleDays.every((day) => expandedScheduleDays[day.dayNumber]) ? t.collapseAllButton : t.expandAllButton}
                </button>
              )}

              {canEditProduction &&
                shootSchedule.scheduleDays.some((day) => day.completed) &&
                shootSchedule.scheduleDays.some((day) => !day.completed) && (
                  <button
                    className="breakdown-action-button"
                    onClick={handlePrepareNextDaysClick}
                    disabled={isPreparingNextDays}
                  >
                    {isPreparingNextDays ? t.preparingNextDaysLabel : t.prepareNextDaysButton}
                  </button>
                )}

              <div className="schedule-days">
                {shootSchedule.scheduleDays.map((day) => {
                  const isDayExpanded = Boolean(expandedScheduleDays[day.dayNumber])
                  return (
                  <div key={day.dayNumber} className={day.completed ? 'schedule-day-card schedule-day-completed' : 'schedule-day-card'}>
                    <button className="breakdown-item-toggle" onClick={() => toggleScheduleDay(day.dayNumber)}>
                      <span className={isDayExpanded ? 'breakdown-item-chevron expanded' : 'breakdown-item-chevron'}>▸</span>
                      <strong>
                        {t.shootDayLabel} {day.dayNumber} — {day.location[language]}
                        {' '}
                        <span className="breakdown-item-meta">
                          ({day.sceneRefs.length} {t.scenesLabel})
                        </span>
                        {day.completed && <span className="schedule-day-completed-badge"> ✓ {t.shootDayCompletedLabel}</span>}
                      </strong>
                    </button>

                    <div className="schedule-day-export-row">
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayMasterBreakdownLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export?day=${day.dayNumber}&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-excel?day=${day.dayNumber}&lang=${language}`}
                      />
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayArtistBreakdownLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day?day=${day.dayNumber}&category=artists&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day-excel?day=${day.dayNumber}&category=artists&lang=${language}`}
                      />
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayLocationBreakdownLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day?day=${day.dayNumber}&category=locations&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day-excel?day=${day.dayNumber}&category=locations&lang=${language}`}
                      />
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayCostumeBreakdownLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day?day=${day.dayNumber}&category=costumes&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day-excel?day=${day.dayNumber}&category=costumes&lang=${language}`}
                      />
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayPropertiesBreakdownLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day?day=${day.dayNumber}&category=properties&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-day-excel?day=${day.dayNumber}&category=properties&lang=${language}`}
                      />
                      <DownloadChoiceButton
                        t={t}
                        label={t.dayCallSheetLabel}
                        pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/call-sheet?day=${day.dayNumber}&lang=${language}`}
                        excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/call-sheet-excel?day=${day.dayNumber}&lang=${language}`}
                      />
                    </div>

                    {isDayExpanded && (
                      <>
                        {groupSceneRefsForDisplay(day.sceneRefs, sceneList, language).map((episodeGroup, epGroupIndex) => (
                          <div key={epGroupIndex} className="schedule-episode-group">
                            {episodeGroup.episodeIndex !== null && (
                              <h5 className="schedule-episode-header">
                                {t.episodeLabel} {episodeGroup.episodeIndex + 1}
                                <span className="breakdown-item-meta">
                                  {' '}
                                  ({episodeGroup.locationGroups.reduce((sum, g) => sum + g.items.length, 0)} {t.scenesLabel})
                                </span>
                              </h5>
                            )}
                            {episodeGroup.locationGroups.map((locationGroup, locGroupIndex) => (
                              <div key={locGroupIndex} className="schedule-location-group">
                                <h6 className="schedule-location-header">
                                  {locationGroup.location || t.unspecifiedLabel}{' '}
                                  <span className="breakdown-item-meta">({locationGroup.items.length} {t.scenesLabel})</span>
                                </h6>
                                <ul className="schedule-day-scenes">
                                  {locationGroup.items.map(({ ref, index, scene }) => {
                                    const isMarking = markingShotDayNumber === day.dayNumber
                                    const sceneKey = `${ref.episodeIndex ?? ''}-${ref.sceneIndex}`
                                    const isEditingScene = editingSceneKey === sceneKey
                                    return (
                                      <li key={index}>
                                        {isMarking && (
                                          <input
                                            type="checkbox"
                                            checked={shotSceneSelections[index] !== false}
                                            onChange={(e) =>
                                              setShotSceneSelections((prev) => ({ ...prev, [index]: e.target.checked }))
                                            }
                                          />
                                        )}
                                        {t.sceneLabel} {scene.sceneNumber ? cleanSceneNumber(scene.sceneNumber) : ref.sceneIndex + 1}: {scene.oneLiner[language]}
                                        {(() => {
                                          const sceneCast = lookupSceneCast(sceneList, scriptBreakdown?.adSheet, ref)
                                          return sceneCast?.length > 0 ? (
                                            <span className="schedule-scene-meta"> — {t.castCalledLabel}: {sceneCast.join(', ')}</span>
                                          ) : null
                                        })()}
                                        {!isEditingScene && (ref.costume || ref.properties) && (
                                          <span className="schedule-scene-meta">
                                            {ref.costume && ` — ${t.costumeLabel}: ${ref.costume}`}
                                            {ref.properties && ` — ${t.propertiesLabel}: ${ref.properties}`}
                                          </span>
                                        )}
                                        {!isEditingScene && ref.adRemark && (
                                          <p className="feedback-note schedule-scene-ad-remark">{t.adRemarkLabel}: {ref.adRemark}</p>
                                        )}
                                        {canEditProduction && !isEditingScene && (
                                          <button className="scene-edit-toggle" onClick={() => handleStartSceneEditClick(ref)}>
                                            {t.editSceneButton}
                                          </button>
                                        )}
                                        {isEditingScene && (
                                          <div className="scene-edit-form">
                                            <MicInput
                                              placeholder={t.costumeLabel}
                                              value={editSceneCostume}
                                              onChange={(e) => setEditSceneCostume(e.target.value)}
                                            />
                                            <MicInput
                                              placeholder={t.propertiesLabel}
                                              value={editSceneProperties}
                                              onChange={(e) => setEditSceneProperties(e.target.value)}
                                            />
                                            <MicInput
                                              placeholder={t.adRemarkLabel}
                                              value={editSceneAdRemark}
                                              onChange={(e) => setEditSceneAdRemark(e.target.value)}
                                            />
                                            <div className="scene-edit-form-actions">
                                              <button
                                                className="choose-button"
                                                onClick={() => handleSaveSceneEditClick(ref)}
                                                disabled={isSavingSceneEdit}
                                              >
                                                {isSavingSceneEdit ? t.savingLabel : t.saveButton}
                                              </button>
                                              <button
                                                className="cancel-button"
                                                onClick={() => setEditingSceneKey(null)}
                                                disabled={isSavingSceneEdit}
                                              >
                                                {t.cancelEditButton}
                                              </button>
                                            </div>
                                          </div>
                                        )}
                                      </li>
                                    )
                                  })}
                                </ul>
                              </div>
                            ))}
                          </div>
                        ))}
                        {day.charactersNeeded?.length > 0 && (
                          <p className="schedule-day-cast">
                            <strong>{t.castCalledLabel}:</strong> {day.charactersNeeded.join(', ')}
                          </p>
                        )}
                        <p className="schedule-day-notes">{day.notes[language]}</p>
                        {canEditProduction && !day.completed && (
                          markingShotDayNumber === day.dayNumber ? (
                            <div className="skip-ahead-controls schedule-mark-shot-controls">
                              <p className="availability-form-intro">{t.dayCompletionReportIntro}</p>
                              <MicTextarea
                                className="skip-ahead-textarea"
                                value={dayCompletionReportText}
                                onChange={(e) => setDayCompletionReportText(e.target.value)}
                                placeholder={t.dayCompletionReportPlaceholder}
                              />
                              <div className="skip-ahead-controls">
                                <button
                                  className="import-export-button"
                                  onClick={() => handleParseDayCompletionClick(day)}
                                  disabled={isParsingDayCompletion || !dayCompletionReportText.trim()}
                                >
                                  {isParsingDayCompletion ? t.parsingDayCompletionLabel : t.interpretReportButton}
                                </button>
                              </div>
                              <AnalyzingProgressBar active={isParsingDayCompletion} label={t.parsingDayCompletionLabel} estimatedSeconds={15} />

                              {dayCompletionParseResult && (
                                <div className="reimport-changes-summary">
                                  <p><strong>{t.interpretedAsHeading}</strong></p>
                                  <p>✅ {t.completedLabel} ({dayCompletionParseResult.completed.length}): {dayCompletionParseResult.completed.map((c) => c.label.split(':')[0]).join(', ')}</p>
                                  <p>🔲 {t.movesToNextDayLabel} ({dayCompletionParseResult.notCompleted.length}): {dayCompletionParseResult.notCompleted.map((c) => c.label.split(':')[0]).join(', ') || t.noneLabel}</p>
                                  <p className="sidebar-section-note">{t.reviewCheckboxesNote}</p>
                                </div>
                              )}

                              <p className="availability-form-intro">{t.extraScenesReportIntro}</p>
                              <MicTextarea
                                className="skip-ahead-textarea"
                                value={extraSceneReportText}
                                onChange={(e) => setExtraSceneReportText(e.target.value)}
                                placeholder={t.extraScenesReportPlaceholder}
                              />

                              {dayCompletionParseResult?.extraMatches?.length > 0 && (
                                <div className="reimport-changes-summary">
                                  <p><strong>{t.extraScenesFoundHeading}</strong></p>
                                  <ul className="schedule-day-scenes">
                                    {dayCompletionParseResult.extraMatches.map((m) => {
                                      const key = `${m.dayNumber}-${m.index}`
                                      return (
                                        <li key={key}>
                                          <input
                                            type="checkbox"
                                            checked={extraSceneSelections[key] !== false}
                                            onChange={(e) =>
                                              setExtraSceneSelections((prev) => ({ ...prev, [key]: e.target.checked }))
                                            }
                                          />
                                          {m.label}
                                        </li>
                                      )
                                    })}
                                  </ul>
                                  <p className="sidebar-section-note">{t.reviewCheckboxesNote}</p>
                                </div>
                              )}

                              <MicTextarea
                                className="skip-ahead-textarea"
                                value={shotCompletionNote}
                                onChange={(e) => setShotCompletionNote(e.target.value)}
                                placeholder={t.completionNotePlaceholder}
                              />
                              <div className="skip-ahead-controls">
                                <button
                                  className="choose-button"
                                  onClick={() => handleConfirmDayShotClick(day)}
                                  disabled={isRecordingShotDay}
                                >
                                  {isRecordingShotDay ? t.recordingShotDayLabel : t.confirmShotScenesButton}
                                </button>
                                <button
                                  className="cancel-button"
                                  onClick={() => {
                                    setMarkingShotDayNumber(null)
                                    setShotCompletionNote('')
                                    setDayCompletionReportText('')
                                    setDayCompletionParseResult(null)
                                    setExtraSceneReportText('')
                                    setExtraSceneSelections({})
                                  }}
                                >
                                  {t.cancelEditButton}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              className="breakdown-action-button"
                              onClick={() => { setMarkingShotDayNumber(day.dayNumber); setShotSceneSelections({}) }}
                            >
                              {t.markDayShotButton}
                            </button>
                          )
                        )}
                      </>
                    )}
                  </div>
                  )
                })}
              </div>

              {shootSchedule.artistSchedule?.length > 0 && (
                <div className="artist-schedule-summary">
                  <button className="breakdown-item-toggle" onClick={() => setIsArtistScheduleExpanded(!isArtistScheduleExpanded)}>
                    <span className={isArtistScheduleExpanded ? 'breakdown-item-chevron expanded' : 'breakdown-item-chevron'}>▸</span>
                    <h4>
                      {t.artistScheduleHeading} <span className="breakdown-item-meta">({shootSchedule.artistSchedule.length})</span>
                    </h4>
                  </button>
                  {isArtistScheduleExpanded &&
                    (() => {
                      const completedByDayNumber = Object.fromEntries(
                        shootSchedule.scheduleDays.map((d) => [d.dayNumber, Boolean(d.completed)])
                      )
                      return shootSchedule.artistSchedule.map((entry) => {
                        const completedFlags = entry.days.map((d) => completedByDayNumber[d.dayNumber])
                        const allDone = completedFlags.every(Boolean)
                        const noneDone = completedFlags.every((c) => !c)
                        const statusClass = allDone ? 'wrapped' : noneDone ? 'pending' : 'in-progress'
                        const statusLabel = allDone ? t.artistStatusWrappedLabel : noneDone ? t.artistStatusPendingLabel : t.artistStatusInProgressLabel
                        return (
                          <p key={entry.character} className={`artist-schedule-row ${statusClass}`}>
                            <span className={`artist-schedule-status-chip ${statusClass}`}>{statusLabel}</span>{' '}
                            <strong>{entry.character}</strong> — {t.totalDaysLabel}: {entry.totalDays} (
                            {entry.days
                              .map((d) => `${t.shootDayLabel} ${d.dayNumber}${d.date ? ` (${formatDisplayDate(d.date)})` : ''}${completedByDayNumber[d.dayNumber] ? ' ✓' : ''}`)
                              .join(', ')}
                            )
                          </p>
                        )
                      })
                    })()}
                </div>
              )}

              {shootSchedule.previousFeedback && (
                <p className="feedback-note">
                  <strong>{t.changesRequestedBadge}</strong> "{shootSchedule.previousFeedback}"
                </p>
              )}

              {(canReviewProduction || shootSchedule.status === 'approved') && (
                <div className="approval-section">
                  {shootSchedule.status === 'approved' ? (
                    <span className="approved-badge">{t.scheduleApprovedBadge}</span>
                  ) : (
                    <>
                      <div className="approval-buttons">
                        <button
                          className="approve-button"
                          onClick={handleApproveScheduleClick}
                          disabled={isApprovingSchedule}
                        >
                          {t.approveScheduleButton}
                        </button>
                        <button
                          className="cancel-button"
                          onClick={() => setShowScheduleFeedbackForm(!showScheduleFeedbackForm)}
                        >
                          {t.requestChangesButton}
                        </button>
                      </div>

                      {showScheduleFeedbackForm && (
                        <div className="feedback-form">
                          <MicTextarea
                            className="feedback-textarea"
                            value={scheduleFeedbackText}
                            onChange={(e) => setScheduleFeedbackText(e.target.value)}
                            placeholder={t.scheduleFeedbackPlaceholder}
                          />
                          <button
                            className="choose-button"
                            onClick={handleSubmitScheduleFeedbackClick}
                            disabled={isSubmittingScheduleFeedback || !scheduleFeedbackText.trim()}
                          >
                            {isSubmittingScheduleFeedback ? t.submittingFeedback : t.submitFeedback}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              <DownloadChoiceButton
                t={t}
                label={t.exportAsPdf}
                className="export-button"
                pdfUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export?lang=${language}`}
                excelUrl={`${BACKEND_URL}/api/shoot-schedule/${shootSchedule.id}/export-excel?lang=${language}`}
              />
            </>
          )}
        </div>
      )}

      {activeAgent === 'production' && sceneList && sceneList.status === 'approved' && !isScreenplayWriter && (
        <div className="three-act-structure" id="stage-ad">
          <h2>{t.adHeading}</h2>
          <AdPapers backendUrl={BACKEND_URL} sceneListId={sceneList.id} refreshKey={shootSchedule?.id ?? 0} />
        </div>
      )}

      {activeAgent === 'production' && sceneList && sceneList.status === 'approved' && currentUser.role === 'admin' && (
        <div className="three-act-structure" id="stage-smart">
          <h2>{t.stageSmartLabel}</h2>
          <SmartScheduler embedded backendUrl={BACKEND_URL} sceneListId={sceneList.id} projectTitle={projectTitle} />
        </div>
      )}

    </div>
      </main>

      {(activeAgent === 'story'
        ? startStage === 'idea' || (conceptId && projectType === 'story')
        : Boolean(agentChatStageKey)) && (
        <aside className="chat-dock">
          {activeAgent === 'production' && agentChatStageKey ? (
            <AgentChatPanel
              t={t}
              BACKEND_URL={BACKEND_URL}
              conceptId={conceptId}
              stageKey={agentChatStageKey}
              currentUserName={currentUser?.name}
              onScheduleUpdated={setShootSchedule}
              onCastMemberUpdated={(castMember) =>
                setCrewMembers((prev) =>
                  prev.some((m) => m.id === castMember.id) ? prev.map((m) => (m.id === castMember.id ? castMember : m)) : [...prev, castMember]
                )
              }
              onBreakdownUpdated={setScriptBreakdown}
            />
          ) : (
            <ChangesChatPanel
              t={t}
              historyKey={`${conceptId ?? 'new'}:${barConfig.stageKey}`}
              barConfig={barConfig}
              isBusy={isBarBusy}
              errorMessage={errorMessage}
              currentUserName={currentUser?.name}
              openSignal={openChangesChatSignal}
              clearDraftHistorySignal={clearDraftHistorySignal}
              dictationLanguage={dictationLanguage}
              onDictationLanguageChange={handleDictationLanguageChange}
            />
          )}
        </aside>
      )}

      {isClapboardOpen && sceneList && (
        <ClapboardFullScreen
          t={t}
          BACKEND_URL={BACKEND_URL}
          conceptId={conceptId}
          sceneListId={sceneList.id}
          bannerUrl={clapboardBannerUrl}
          onBannerUpdated={setClapboardBannerUrl}
          canEditProduction={canEditProduction}
          sceneOptions={
            shootSchedule
              ? [...new Set(
                  (shootSchedule.scheduleDays ?? []).flatMap((day) =>
                    (day.sceneRefs ?? []).map((ref) => {
                      const scene = lookupScene(sceneList, ref)
                      const label = scene?.sceneNumber || String(ref.sceneIndex + 1)
                      return sceneList.episodeScenes ? `Ep${ref.episodeIndex + 1} Sc${label}` : `Sc${label}`
                    })
                  )
                )]
              : []
          }
          onClose={() => setIsClapboardOpen(false)}
        />
      )}
    </div>
    </DictationContext.Provider>
  )
}

export default App
