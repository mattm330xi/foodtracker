<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { shiftDateStr } from '$lib/dateRange';
  import {
    DEFAULT_WORKOUT_TIME, MAX_MEMO_SECONDS, SEASON, alertsForDay, checkpointProgress, daysLeft, hasGame, isMonday,
    isTrainingDay, latestGameDate, missStreak, planFor, type Checkin, type CheckinStatus, type Score,
  } from '$lib/season';

  let loaded = $state(false);
  let error = $state('');
  let busy = $state(false);

  let today = $state('');
  let checkins = $state<Checkin[]>([]);
  let scores = $state<Score[]>([]);
  let memos = $state<Array<{ date: string; created_at: string }>>([]);
  let workoutTime = $state(DEFAULT_WORKOUT_TIME);
  let extras = $state<Array<{ id: number; date: string; minutes: number; miles: number | null }>>([]);
  let extraMinutes = $state<number | null>(null);
  let extraMiles = $state<number | null>(null);

  let offerMini = $state(false);
  let offerLater = $state(false);
  let laterTime = $state<string | null>(null);
  let now = $state('');
  let customTime = $state('');

  const LATER_OPTIONS = ['10:00', '12:00', '15:00', '18:00', '20:00'];
  let effort = $state(5);
  let sharpness = $state(5);
  let soreness = $state(5);
  let scoreSaved = $state(false);

  let recorder: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;
  let recording = $state(false);

  let pushSupported = $state(false);
  let pushKey = $state<string | null>(null);
  let pushOn = $state(false);
  let pushNote = $state('');

  const LABELS: Record<CheckinStatus, string> = {
    done: 'Done', mini: 'Did 5 minutes', sick: 'Sick', hurt: 'Hurt', busy: 'Not today', paused: 'Paused', nogame: 'No game',
  };

  const plan = $derived(today ? planFor(today, checkins) : null);
  const training = $derived(!!today && isTrainingDay(today));
  const status = $derived(checkins.find((c) => c.date === today)?.status);
  const misses = $derived(today ? missStreak(today, checkins) : 0);
  const progress = $derived(checkpointProgress(checkins));
  const gameDate = $derived(today ? latestGameDate(today) : '');
  const played = $derived(!!gameDate && hasGame(gameDate, checkins));
  const nextDay = $derived(gameDate !== today);
  const gameScore = $derived(scores.find((s) => s.date === gameDate));
  const alerts = $derived(today ? alertsForDay(today, checkins, workoutTime, gameScore?.soreness != null, laterTime) : []);
  const paused = $derived(checkins.some((c) => c.date >= today && c.status === 'paused'));
  const memo = $derived(memos[0]);

  function formatDate(date: string): string {
    return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function formatTime(time: string): string {
    const [h, m] = time.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  }

  async function api(path: string, options: RequestInit = {}) {
    const res = await fetch(path, { ...options, signal: AbortSignal.timeout(15000) });
    if (res.status === 401) {
      window.location.href = '/login';
      throw new Error('Please sign in again.');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Something went wrong. Try again.');
    return body;
  }

  const post = (path: string, body: object) =>
    api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  async function load() {
    const data = await api('/api/season');
    today = data.today;
    checkins = data.checkins;
    scores = data.scores;
    memos = data.memos;
    extras = data.extras;
    workoutTime = data.workoutTime;
    laterTime = data.laterTime;
    now = data.now;
    const existing = scores.find((s) => s.date === latestGameDate(data.today));
    if (existing) {
      effort = existing.effort;
      sharpness = existing.sharpness;
      soreness = existing.soreness ?? 5;
    }
    loaded = true;
  }

  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await work();
    } catch (e) {
      error = e instanceof Error ? e.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }

  const checkin = (value: CheckinStatus | null) => run(async () => {
    await post('/api/season', { action: 'checkin', date: today, status: value });
    offerMini = false;
    await load();
  });

  const setLater = (time: string | null) => run(async () => {
    await post('/api/season', { action: 'later', time });
    offerLater = false;
    customTime = '';
    await load();
  });

  const saveScore = () => run(async () => {
    await post('/api/season', { action: 'score', date: gameDate, effort, sharpness, soreness: nextDay ? soreness : null });
    await load();
    scoreSaved = true;
  });

  const setPaused = (days: number | null) => run(async () => {
    await post('/api/season', days ? { action: 'pause', days } : { action: 'resume' });
    await load();
  });

  const addExtra = () => run(async () => {
    await post('/api/season', { action: 'extra', minutes: extraMinutes, miles: extraMiles || null });
    extraMinutes = null;
    extraMiles = null;
    await load();
  });

  const removeExtra = (id: number) => run(async () => {
    await post('/api/season', { action: 'removeExtra', id });
    await load();
  });

  const saveTime = () => run(() => post('/api/season', { action: 'settings', workoutTime }));

  function releaseMic() {
    clearTimeout(stopTimer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    recorder = null;
    recording = false;
  }

  function readBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(';base64,')[1] ?? '');
      reader.onerror = () => reject(new Error('Could not read the recording.'));
      reader.readAsDataURL(blob);
    });
  }

  const startRecording = () => run(async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('The microphone is blocked. Allow it for this site and try again.');
    }
    if (destroyed) return releaseMic();
    const chunks: Blob[] = [];
    const date = gameDate;
    const active = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
    recorder = active;
    active.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    active.onstop = () => {
      releaseMic();
      if (destroyed || !chunks.length) return;
      run(async () => {
        const mime = active.mimeType || 'audio/webm';
        await post('/api/season/memo', { date, mime, data: await readBase64(new Blob(chunks, { type: mime })) });
        await load();
      });
    };
    active.start();
    recording = true;
    stopTimer = setTimeout(stopRecording, MAX_MEMO_SECONDS * 1000);
  });

  function stopRecording() {
    if (recorder?.state === 'recording') recorder.stop();
  }

  const deleteMemo = (date: string) => run(async () => {
    if (!confirm('Delete this recording? It cannot be recovered.')) return;
    await api(`/api/season/memo?date=${date}`, { method: 'DELETE' });
    await load();
  });

  async function checkPush() {
    pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!pushSupported) return;
    pushKey = (await api('/api/push')).publicKey;
    const reg = await navigator.serviceWorker.getRegistration();
    pushOn = !!(await reg?.pushManager.getSubscription());
  }

  function keyBytes(key: string): Uint8Array<ArrayBuffer> {
    const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }

  const enablePush = () => run(async () => {
    pushNote = '';
    if ((await Notification.requestPermission()) !== 'granted') {
      throw new Error('Notifications are blocked. Allow them for this app in your phone settings.');
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey!) });
    await post('/api/push', { action: 'subscribe', endpoint: sub.endpoint });
    pushOn = true;
    pushNote = 'Reminders are on for this device.';
  });

  const disablePush = () => run(async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await post('/api/push', { action: 'unsubscribe', endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    pushOn = false;
    pushNote = 'Reminders are off for this device.';
  });

  const testPush = () => run(async () => {
    await post('/api/push', { action: 'test' });
    pushNote = 'Sent. It should arrive within a few seconds.';
  });

  onMount(() => {
    run(load);
    // Separate from run(), so a slow check never holds up the check-in buttons.
    checkPush().catch(() => { pushNote = 'Could not check reminders. Reload to try again.'; });
  });

  onDestroy(() => {
    destroyed = true;
    if (recorder?.state === 'recording') recorder.stop();
    releaseMic();
  });
</script>

<svelte:head><title>Soccer season</title></svelte:head>

<main>
  <header>
    <a class="back" href="/">Food Tracker</a>
    <h1>Soccer season</h1>
    {#if loaded}
      <p class="sub">
        {#if today > SEASON.end}This block is over.
        {:else}{daysLeft(today)} days left in this block. The goal: still running hard at 7:45.{/if}
      </p>
    {/if}
  </header>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if !loaded}
    {#if !error}<div class="skeleton block"></div><div class="skeleton block"></div>{/if}
  {:else if plan}
    <section class="card">
      <h2>{formatDate(today)}</h2>
      <h3>{plan.title}{#if training}<span class="minutes">{plan.minutes} min</span>{/if}</h3>
      <ul>{#each plan.steps as step}<li>{step}</li>{/each}</ul>

      {#if training}
        {#if status}
          <p class="logged">Logged: {LABELS[status]}</p>
          {#if status === 'hurt'}<p class="hint">Rest it. Get anything sharp or lingering checked.</p>{/if}
          <button class="link" disabled={busy} onclick={() => checkin(null)}>Change</button>
        {:else if offerMini}
          <p class="hint">Would 5 minutes work? It counts fully.</p>
          {#if memo}
            <p class="hint">You, week of {formatDate(memo.date)}:</p>
            <audio controls preload="none" src={`/api/season/memo?date=${memo.date}`}></audio>
          {/if}
          <div class="row">
            <button class="primary btn-press" disabled={busy} onclick={() => checkin('mini')}>I did 5 minutes</button>
            <button class="btn-press" disabled={busy} onclick={() => checkin('busy')}>Not today</button>
          </div>
          <button class="link" onclick={() => (offerMini = false)}>Back</button>
        {:else if offerLater}
          <p class="hint">Remind me again at:</p>
          <div class="row wrap">
            {#each LATER_OPTIONS.filter((t) => t > now) as t}
              <button class="btn-press" disabled={busy} onclick={() => setLater(t)}>{formatTime(t)}</button>
            {/each}
          </div>
          <form class="custom" onsubmit={(e) => { e.preventDefault(); setLater(customTime); }}>
            <label class="time">Another time <input type="time" required bind:value={customTime} /></label>
            <button class="btn-press" disabled={busy}>Set</button>
          </form>
          <button class="link" onclick={() => (offerLater = false)}>Back</button>
        {:else}
          {#if laterTime}
            <p class="logged">Moved to {formatTime(laterTime)}</p>
          {/if}
          {#if misses >= 1 && memo}
            <p class="hint">You, week of {formatDate(memo.date)}:</p>
            <audio controls preload="none" src={`/api/season/memo?date=${memo.date}`}></audio>
          {/if}
          <div class="row">
            <button class="primary btn-press" disabled={busy} onclick={() => checkin('done')}>Done</button>
            <button class="primary btn-press" disabled={busy} onclick={() => checkin('mini')}>Did 5 minutes</button>
          </div>
          <div class="row">
            <button class="btn-press" disabled={busy} onclick={() => checkin('sick')}>Sick</button>
            <button class="btn-press" disabled={busy} onclick={() => checkin('hurt')}>Hurt</button>
            <button class="btn-press" disabled={busy} onclick={() => (offerMini = true)}>Not feeling it</button>
          </div>
          <button class="btn-press" disabled={busy} onclick={() => (offerLater = true)}>{laterTime ? 'Pick another time' : 'Later today'}</button>
        {/if}
      {:else if isMonday(today)}
        {#if status === 'nogame'}
          <button class="link" disabled={busy} onclick={() => checkin(null)}>There is a game after all</button>
        {:else if played}
          <button class="btn-press" disabled={busy} onclick={() => checkin('nogame')}>No game tonight</button>
        {/if}
      {/if}
    </section>

    <section class="card">
      <h2>Extra activity</h2>
      <p class="hint">Anything outside the plan. On workout days, tap Done as well.</p>
      <form class="extra" onsubmit={(e) => { e.preventDefault(); addExtra(); }}>
        <label>Minutes <input type="number" inputmode="numeric" min="1" max="600" step="1" required bind:value={extraMinutes} /></label>
        <label>Miles, if any <input type="number" inputmode="decimal" min="0.1" max="100" step="any" bind:value={extraMiles} /></label>
        <button class="btn-press" disabled={busy}>Add</button>
      </form>
      {#if extras.length}
        <ul class="extras">
          {#each extras as x (x.id)}
            <li><span>{formatDate(x.date)}: {x.minutes} min{x.miles ? `, ${x.miles} mi` : ''}</span>
              <button class="link" disabled={busy} aria-label={`Remove ${formatDate(x.date)}, ${x.minutes} minutes`} onclick={() => removeExtra(x.id)}>Remove</button></li>
          {/each}
        </ul>
      {/if}
    </section>

    <section class="card">
      <h2>Two-week trial</h2>
      <p class="big">{progress.done} of {progress.target}</p>
      <p class="hint">Sessions needed by {formatDate(shiftDateStr(SEASON.checkpoint, -1))}. Sick, hurt and paused days don't count against you.</p>
    </section>

    <section class="card">
      {#if played}
      <h2>Game on {formatDate(gameDate)}</h2>
      <label>How hard you ran in the last 30 minutes <output>{effort}</output>
        <input type="range" min="1" max="10" bind:value={effort} oninput={() => (scoreSaved = false)} /></label>
      <label>How sharp you played <output>{sharpness}</output>
        <input type="range" min="1" max="10" bind:value={sharpness} oninput={() => (scoreSaved = false)} /></label>
      {#if nextDay}
        <label>How sore you were on Tuesday <output>{soreness}</output>
          <input type="range" min="1" max="10" bind:value={soreness} oninput={() => (scoreSaved = false)} /></label>
      {:else}
        <p class="hint">Soreness gets added tomorrow.</p>
      {/if}
      <button class="primary btn-press" disabled={busy} onclick={saveScore}>{scoreSaved ? 'Saved' : gameScore ? 'Update scores' : 'Save scores'}</button>

      {/if}
      <h3 class:gap={played}>Voice memo</h3>
      <p class="hint">Up to {MAX_MEMO_SECONDS} seconds: {played ? 'how the game went and what you wish you had done' : 'why you want to still be running hard at 7:45'}. It comes back when you're about to skip.</p>
      {#if recording}
        <button class="danger btn-press" onclick={stopRecording}>Stop and save</button>
      {:else}
        <button class="btn-press" disabled={busy} onclick={startRecording}>{memo?.date === gameDate ? 'Record again' : 'Record'}</button>
      {/if}
      {#if memo && !recording}
        <p class="hint">Latest, week of {formatDate(memo.date)}:</p>
        <audio controls preload="none" src={`/api/season/memo?date=${memo.date}&v=${encodeURIComponent(memo.created_at)}`}></audio>
        <button class="link" disabled={busy} onclick={() => deleteMemo(memo.date)}>Delete recording</button>
      {/if}
    </section>

    {#if scores.length}
      <section class="card">
        <h2>Game by game</h2>
        <table>
          <thead><tr><th>Game</th><th>Last 30</th><th>Sharp</th><th>Sore</th></tr></thead>
          <tbody>
            {#each scores as s}<tr><td>{formatDate(s.date)}</td><td>{s.effort}</td><td>{s.sharpness}</td><td>{s.soreness ?? '–'}</td></tr>{/each}
          </tbody>
        </table>
      </section>
    {/if}

    <section class="card">
      <h2>Reminders</h2>
      <label class="time">Workout time
        <input type="time" bind:value={workoutTime} onchange={saveTime} /></label>
      {#if alerts.length}
        <p class="hint">Today, unless you log something first:</p>
        <ul>{#each alerts as a}<li>{formatTime(a.time)}: {a.title}</li>{/each}</ul>
      {:else}
        <p class="hint">Nothing scheduled today.</p>
      {/if}

      {#if !pushSupported}
        <p class="hint">This browser can't receive reminders.</p>
      {:else if !pushKey}
        <p class="hint">Reminders aren't set up on the server yet.</p>
      {:else if pushOn}
        <div class="row">
          <button class="btn-press" disabled={busy} onclick={testPush}>Send a test</button>
          <button class="btn-press" disabled={busy} onclick={disablePush}>Turn off</button>
        </div>
      {:else}
        <button class="primary btn-press" disabled={busy} onclick={enablePush}>Turn on for this device</button>
      {/if}
      {#if pushNote}<p class="hint" role="status">{pushNote}</p>{/if}

      <h3 class="gap">Need a break?</h3>
      {#if paused}
        <p class="hint">Paused. No reminders until it ends.</p>
        <button class="btn-press" disabled={busy} onclick={() => setPaused(null)}>Resume now</button>
      {:else}
        <div class="row">
          <button class="btn-press" disabled={busy} onclick={() => setPaused(3)}>Pause 3 days</button>
          <button class="btn-press" disabled={busy} onclick={() => setPaused(7)}>Pause a week</button>
        </div>
      {/if}
    </section>
  {/if}
</main>

<style>
  main { max-width: 560px; margin: 0 auto; padding: calc(16px + var(--safe-top)) 16px calc(32px + var(--safe-bottom)); display: grid; gap: 16px; }
  .back { display: inline-block; padding: 8px 0; color: var(--primary-dark); font-weight: 600; }
  .sub, .hint { color: var(--text-secondary); font-size: 15px; }
  .sub { margin-top: 4px; }
  .block { height: 160px; }
  .error { background: var(--danger-bg); border: 1px solid var(--danger-border); color: var(--text-primary); border-radius: var(--radius-sm); padding: 12px; }
  section { padding: 16px; display: grid; gap: 12px; }
  h3 { display: flex; justify-content: space-between; gap: 12px; font-size: 20px; }
  h3.gap { margin-top: 8px; font-size: 17px; }
  .minutes { color: var(--text-secondary); font-weight: 500; white-space: nowrap; }
  ul { padding-left: 20px; display: grid; gap: 4px; }
  .row { display: flex; gap: 8px; }
  .row button { flex: 1; }
  .wrap { flex-wrap: wrap; }
  .wrap button { flex: 1 0 30%; }
  .custom { display: flex; gap: 8px; align-items: center; }
  .custom label { flex: 1; }
  button { min-height: 48px; padding: 8px 14px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--surface); color: var(--text-primary); font-weight: 600; }
  button:disabled { opacity: 0.5; }
  button.primary { background: var(--primary-bg-strong); border-color: var(--primary); }
  button.danger { background: var(--danger-bg); border-color: var(--danger); }
  button.link { min-height: 40px; border: none; background: none; color: var(--text-secondary); justify-self: start; padding: 0; text-decoration: underline; }
  button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--primary-dark); outline-offset: 2px; }
  .logged { font-weight: 600; }
  .big { font-size: 32px; font-weight: 700; line-height: 1.1; font-variant-numeric: tabular-nums; }
  label { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; }
  label output { font-weight: 700; font-variant-numeric: tabular-nums; }
  input[type='range'] { grid-column: 1 / -1; width: 100%; height: 32px; accent-color: var(--primary); }
  label.time { align-items: center; }
  input[type='time'] { background: var(--surface); color: var(--text-primary); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); padding: 8px 10px; min-height: 44px; }
  audio { width: 100%; }
  .extra { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: end; }
  .extra label { grid-template-columns: 1fr; font-size: 15px; }
  input[type='number'] { width: 100%; min-height: 48px; padding: 8px 10px; background: var(--surface); color: var(--text-primary); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); }
  .extras { list-style: none; padding: 0; }
  .extras li { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 8px 0; border-bottom: 1px solid var(--border); }
  th { font-size: 13px; color: var(--text-secondary); font-weight: 600; }
  th:first-child, td:first-child { text-align: left; }
</style>
