import { useEffect, useRef, useState } from 'react';
import { convertMeetingRecording, saveMeetingRecording, summarizeMeetingRecording, updateFolder } from '../api.js';

const PREFERRED_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
const RECORDING_BITS_PER_SECOND = 48000;
const CHUNK_INTERVAL_MS = 1000;
const SILENT_LEVEL = 0.02;
const LOUD_LEVEL = 0.92;

function defaultMeetingTitle() {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
  ].join('-');
  return `회의록 ${stamp} ${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${pad(minutes)}:${pad(seconds)}`;
}

function supportedMimeType() {
  if (typeof MediaRecorder !== 'function' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  return PREFERRED_MIME_TYPES.find((mimeType) => {
    try {
      return MediaRecorder.isTypeSupported(mimeType);
    } catch (error) {
      return false;
    }
  }) || '';
}

function microphoneErrorMessage(error) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') return '마이크 사용이 거부되었습니다.';
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') return '마이크를 찾지 못했습니다.';
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') return '마이크를 열 수 없습니다.';
    if (error.name === 'SecurityError') return '이 환경에서는 마이크를 사용할 수 없습니다.';
  }
  return '마이크를 열지 못했습니다.';
}

function stopStream(stream) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch (error) {
      console.error('마이크를 멈추지 못했습니다.', error);
    }
  }
}

function levelMessage(level) {
  if (level >= LOUD_LEVEL) return '소리가 너무 큽니다. 마이크와 거리를 두세요.';
  if (level <= SILENT_LEVEL) return '소리가 들리지 않습니다. 마이크와 음소거를 확인하세요.';
  return '소리가 들어오고 있습니다.';
}

function speakerLevelMessage(level) {
  if (level <= SILENT_LEVEL) return '소리가 들리지 않습니다. 시스템 오디오 공유를 확인하세요.';
  return '소리가 들어오고 있습니다.';
}

function speakerOrMicrophoneMessage(error) {
  if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) {
    return '스피커 소리 공유가 취소되었습니다. 화면 공유에서 시스템 오디오를 허용해 주세요.';
  }
  return microphoneErrorMessage(error);
}

async function openSpeakerStream() {
  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
    throw new Error('이 브라우저는 스피커 소리를 녹음하지 못합니다.');
  }
  const attempts = [
    {
      video: { frameRate: 1 },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include',
    },
    { video: true, audio: true },
  ];
  let lastError = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getDisplayMedia(constraints);
    } catch (error) {
      lastError = error;
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) throw error;
    }
  }
  throw lastError || new Error('스피커 소리를 열지 못했습니다.');
}

function mixMicrophoneAndSpeaker(microphoneStream, speakerTracks) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) throw new Error('이 브라우저는 마이크와 스피커를 함께 녹음하지 못합니다.');
  const audioContext = new AudioContextClass();
  const destination = audioContext.createMediaStreamDestination();
  const microphoneSource = audioContext.createMediaStreamSource(microphoneStream);
  const speakerSource = audioContext.createMediaStreamSource(new MediaStream(speakerTracks));
  const microphoneAnalyser = audioContext.createAnalyser();
  const speakerAnalyser = audioContext.createAnalyser();
  microphoneAnalyser.fftSize = 2048;
  speakerAnalyser.fftSize = 2048;
  const microphonePanner = audioContext.createStereoPanner();
  const speakerPanner = audioContext.createStereoPanner();
  microphonePanner.pan.value = -1;
  speakerPanner.pan.value = 1;
  microphoneSource.connect(microphoneAnalyser);
  microphoneAnalyser.connect(microphonePanner);
  microphonePanner.connect(destination);
  speakerSource.connect(speakerAnalyser);
  speakerAnalyser.connect(speakerPanner);
  speakerPanner.connect(destination);
  return { audioContext, stream: destination.stream, microphoneAnalyser, speakerAnalyser };
}

function peakOf(analyser, samples) {
  analyser.getFloatTimeDomainData(samples);
  let peak = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const magnitude = Math.abs(samples[index] || 0);
    if (magnitude > peak) peak = magnitude;
  }
  return Math.min(1, peak);
}

export default function MeetingPane({ folderOptions, initialFolderId, onOpenDocument, onLibraryChanged }) {
  const [title, setTitle] = useState(defaultMeetingTitle);
  const [sessionFolder, setSessionFolder] = useState(null);
  const [moveFolderId, setMoveFolderId] = useState(initialFolderId ?? null);
  const [isMoving, setIsMoving] = useState(false);
  const [microphones, setMicrophones] = useState([]);
  const [microphoneId, setMicrophoneId] = useState('');
  const [microphoneMessage, setMicrophoneMessage] = useState('마이크를 확인하는 중…');
  const [phase, setPhase] = useState('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [microphoneLevel, setMicrophoneLevel] = useState(0);
  const [speakerLevel, setSpeakerLevel] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [savedAudio, setSavedAudio] = useState(null);
  const [savedTranscript, setSavedTranscript] = useState(null);
  const [savedSummary, setSavedSummary] = useState(null);
  const [transcriptText, setTranscriptText] = useState('');
  const sessionRef = useRef(null);

  const isBusy = phase === 'recording' || phase === 'paused' || phase === 'saving';
  const canRecord = phase === 'idle' || phase === 'done';

  useEffect(() => {
    let cancelled = false;

    async function loadMicrophones() {
      if (!navigator.mediaDevices?.enumerateDevices || !navigator.mediaDevices.getUserMedia) {
        setMicrophoneMessage('이 브라우저는 녹음을 지원하지 않습니다.');
        return;
      }
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
        stopStream(probe);
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (cancelled) return;
        const inputs = devices
          .filter((device) => device.kind === 'audioinput' && device.deviceId)
          .map((device, index) => ({
            deviceId: device.deviceId,
            label: device.label.trim() || `마이크 ${index + 1}`,
          }));
        setMicrophones(inputs);
        setMicrophoneId((current) => current || inputs[0]?.deviceId || '');
        setMicrophoneMessage(inputs.length > 0 ? '' : '사용할 마이크가 없습니다.');
      } catch (error) {
        if (!cancelled) setMicrophoneMessage(microphoneErrorMessage(error));
      }
    }

    loadMicrophones();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => () => {
    releaseSession(sessionRef.current);
    sessionRef.current = null;
  }, []);

  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const timerId = window.setInterval(() => {
      const session = sessionRef.current;
      if (!session) return;
      setElapsedMs(currentElapsed(session));
    }, 250);
    return () => window.clearInterval(timerId);
  }, [phase]);

  async function startRecording() {
    setErrorMessage('');
    setStatusMessage('');
    setSavedAudio(null);
    setSavedTranscript(null);
    setSavedSummary(null);
    setSessionFolder(null);
    setTranscriptText('');
    const mimeType = supportedMimeType();
    if (!mimeType) {
      setErrorMessage('이 브라우저는 녹음 형식을 지원하지 않습니다.');
      return;
    }
    if (!microphoneId) {
      setErrorMessage(microphoneMessage || '마이크를 선택해 주세요.');
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMessage('제목을 입력해 주세요.');
      return;
    }

    let displayStream = null;
    let microphoneStream = null;
    let mixed = null;
    try {
      if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
        setErrorMessage('이 브라우저는 스피커 소리를 녹음하지 못합니다.');
        return;
      }
      displayStream = await openSpeakerStream();
      const speakerTracks = displayStream.getAudioTracks();
      if (speakerTracks.length === 0) {
        stopStream(displayStream);
        setErrorMessage('스피커 소리가 없습니다. 화면 공유에서 시스템 오디오 또는 탭 오디오를 켜 주세요.');
        return;
      }
      microphoneStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: { exact: microphoneId },
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      mixed = mixMicrophoneAndSpeaker(microphoneStream, speakerTracks);
      const recorder = new MediaRecorder(mixed.stream, {
        mimeType,
        audioBitsPerSecond: RECORDING_BITS_PER_SECOND,
      });
      const session = {
        microphoneStream,
        displayStream,
        stream: mixed.stream,
        recorder,
        chunks: [],
        mimeType,
        startedAt: Date.now(),
        pauseStartedAt: null,
        pausedMs: 0,
        finishing: false,
        audioContext: mixed.audioContext,
        analyserTimer: null,
      };
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size > 0) session.chunks.push(event.data);
      });
      recorder.addEventListener('error', () => {
        setErrorMessage('녹음 중 오류가 발생했습니다.');
      });
      for (const track of displayStream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (sessionRef.current === session && !session.finishing && session.recorder.state !== 'inactive') {
            finishRecording();
          }
        });
      }
      sessionRef.current = session;
      startLevelMeters(session, mixed.microphoneAnalyser, mixed.speakerAnalyser);
      recorder.start(CHUNK_INTERVAL_MS);
      setElapsedMs(0);
      setMicrophoneLevel(0);
      setSpeakerLevel(0);
      setPhase('recording');
    } catch (error) {
      if (mixed?.audioContext) mixed.audioContext.close().catch(() => {});
      stopStream(microphoneStream);
      stopStream(displayStream);
      setErrorMessage(error instanceof DOMException && error.name !== 'NotAllowedError' && error.name !== 'AbortError'
        ? microphoneErrorMessage(error)
        : speakerOrMicrophoneMessage(error));
    }
  }

  function startLevelMeters(session, microphoneAnalyser, speakerAnalyser) {
    const microphoneSamples = new Float32Array(microphoneAnalyser.fftSize);
    const speakerSamples = new Float32Array(speakerAnalyser.fftSize);
    session.analyserTimer = window.setInterval(() => {
      setMicrophoneLevel(peakOf(microphoneAnalyser, microphoneSamples));
      setSpeakerLevel(peakOf(speakerAnalyser, speakerSamples));
    }, 120);
  }

  function pauseRecording() {
    const session = sessionRef.current;
    if (!session || session.recorder.state !== 'recording') return;
    if (typeof session.recorder.pause !== 'function') {
      setErrorMessage('이 브라우저는 일시정지를 지원하지 않습니다.');
      return;
    }
    session.recorder.pause();
    session.pauseStartedAt = Date.now();
    setElapsedMs(currentElapsed(session));
    setPhase('paused');
  }

  function resumeRecording() {
    const session = sessionRef.current;
    if (!session || session.recorder.state !== 'paused') return;
    if (session.pauseStartedAt) {
      session.pausedMs += Date.now() - session.pauseStartedAt;
      session.pauseStartedAt = null;
    }
    session.recorder.resume();
    setPhase('recording');
  }

  async function finishRecording() {
    const session = sessionRef.current;
    if (!session || session.finishing) return;
    session.finishing = true;
    setPhase('saving');
    setStatusMessage('회의록 임시 폴더에 녹음을 저장하는 중…');
    setErrorMessage('');
    try {
      const blob = await stopRecorder(session);
      releaseSession(session);
      sessionRef.current = null;
      setMicrophoneLevel(0);
      setSpeakerLevel(0);
      if (!blob || blob.size < 256) {
        setPhase('idle');
        setStatusMessage('');
        setErrorMessage('녹음이 너무 짧습니다. 다시 녹음해 주세요.');
        return;
      }
      const formData = new FormData();
      const extension = blob.type.includes('ogg') ? 'ogg' : 'webm';
      formData.append('audio', blob, `meeting.${extension}`);
      formData.append('title', title.trim());
      formData.append('folderId', '');
      const saved = await saveMeetingRecording(formData);
      setSavedAudio(saved.audioDocument || null);
      setSessionFolder(saved.sessionFolder || null);
      setPhase('done');
      onLibraryChanged?.();
      if (!saved.audioDocument?.id) {
        setStatusMessage('');
        setErrorMessage('녹음을 저장하지 못했습니다.');
        return;
      }
      await extractTranscript(saved.audioDocument.id);
    } catch (error) {
      releaseSession(sessionRef.current);
      sessionRef.current = null;
      setMicrophoneLevel(0);
      setSpeakerLevel(0);
      setPhase('idle');
      setStatusMessage('');
      setErrorMessage(error.message || '회의록을 저장하지 못했습니다.');
    }
  }

  async function extractTranscript(audioDocumentId) {
    setPhase('saving');
    setStatusMessage('텍스트를 추출하는 중…');
    setErrorMessage('');
    try {
      const result = await convertMeetingRecording(audioDocumentId);
      const transcript = result.transcriptDocument || null;
      setSavedTranscript(transcript);
      setTranscriptText(transcript?.contentText || '');
      onLibraryChanged?.();
      if (!transcript?.id) {
        setPhase('done');
        setStatusMessage('');
        setErrorMessage('텍스트를 추출하지 못했습니다.');
        return;
      }
      await createMinutesDocument(transcript.id);
    } catch (error) {
      setPhase('done');
      setStatusMessage('');
      setErrorMessage(error.message || '텍스트 추출에 실패했습니다.');
    }
  }

  async function createMinutesDocument(transcriptDocumentId) {
    setPhase('saving');
    setStatusMessage('회의록 템플릿으로 문서를 만드는 중…');
    setErrorMessage('');
    try {
      const result = await summarizeMeetingRecording(transcriptDocumentId);
      setSavedSummary(result.summaryDocument || null);
      if (result.summaryDocument?.contentText) setTranscriptText(result.summaryDocument.contentText);
      setStatusMessage(result.summaryDocument ? '회의록 문서를 만들었습니다.' : '');
      setErrorMessage(result.conversionError || '');
      setPhase('done');
      onLibraryChanged?.();
    } catch (error) {
      setPhase('done');
      setStatusMessage('');
      setErrorMessage(error.message || '회의록 문서를 만들지 못했습니다.');
    }
  }

  async function retryConversion() {
    if (!savedAudio?.id) return;
    await extractTranscript(savedAudio.id);
  }

  async function moveSessionFolder() {
    if (!sessionFolder?.id || isMoving) return;
    if ((moveFolderId ?? null) === (sessionFolder.parentId ?? null)) {
      setErrorMessage('이미 그 폴더 안에 있습니다.');
      return;
    }
    setIsMoving(true);
    setErrorMessage('');
    try {
      const moved = await updateFolder(sessionFolder.id, { parentId: moveFolderId });
      setSessionFolder(moved);
      setStatusMessage('회의록 폴더를 옮겼습니다.');
      onLibraryChanged?.();
    } catch (error) {
      setErrorMessage(error.message || '폴더를 옮기지 못했습니다.');
    } finally {
      setIsMoving(false);
    }
  }

  function resetComposer() {
    setTitle(defaultMeetingTitle());
    setSavedAudio(null);
    setSavedTranscript(null);
    setSavedSummary(null);
    setSessionFolder(null);
    setTranscriptText('');
    setErrorMessage('');
    setStatusMessage('');
    setElapsedMs(0);
    setPhase('idle');
  }

  return (
    <section className="meeting-pane">
      <header className="meeting-header">
        <h2>회의록 작성</h2>
        <p>녹음은 회의록 임시 폴더 아래 년월일시분 폴더에 저장됩니다. 텍스트를 추출한 뒤 회의록 문서로 만들고, 나온 회의록은 다른 폴더로 옮길 수 있습니다.</p>
      </header>

      <div className="meeting-form">
        <label className="field">
          <span>제목</span>
          <input
            type="text"
            value={title}
            maxLength={280}
            disabled={isBusy}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="field">
          <span>마이크</span>
          <select
            value={microphoneId}
            disabled={isBusy || microphones.length === 0}
            onChange={(event) => setMicrophoneId(event.target.value)}
          >
            {microphones.length === 0 ? <option value="">마이크 없음</option> : null}
            {microphones.map((microphone) => (
              <option key={microphone.deviceId} value={microphone.deviceId}>{microphone.label}</option>
            ))}
          </select>
        </label>
      </div>

      {microphoneMessage ? <p className="form-error">{microphoneMessage}</p> : null}

      <div className="meeting-stage" aria-live="polite">
        <p className="meeting-timer">{formatDuration(elapsedMs)}</p>
        <div className="meeting-levels">
          <div>
            <p className="meeting-level-copy">마이크 {phase === 'recording' || phase === 'paused' ? levelMessage(microphoneLevel) : '대기'}</p>
            <div className="meeting-level" aria-hidden="true">
              <span style={{ width: `${Math.round(microphoneLevel * 100)}%` }} />
            </div>
          </div>
          <div>
            <p className="meeting-level-copy">스피커 {phase === 'recording' || phase === 'paused' ? speakerLevelMessage(speakerLevel) : '대기'}</p>
            <div className="meeting-level" aria-hidden="true">
              <span style={{ width: `${Math.round(speakerLevel * 100)}%` }} />
            </div>
          </div>
        </div>
        <div className="meeting-actions">
          {canRecord ? (
            <button type="button" className="primary-button" onClick={startRecording}>녹음 시작</button>
          ) : null}
          {phase === 'recording' ? (
            <button type="button" className="ghost-button" onClick={pauseRecording}>일시정지</button>
          ) : null}
          {phase === 'paused' ? (
            <button type="button" className="ghost-button" onClick={resumeRecording}>이어서 녹음</button>
          ) : null}
          {phase === 'recording' || phase === 'paused' ? (
            <button type="button" className="danger-button" onClick={finishRecording}>녹음 끝내고 변환</button>
          ) : null}
          {phase === 'saving' ? <button type="button" className="ghost-button" disabled>변환 중…</button> : null}
          {phase === 'done' && savedAudio && !savedTranscript ? (
            <button type="button" className="primary-button" onClick={retryConversion}>텍스트 추출</button>
          ) : null}
          {phase === 'done' && savedTranscript && !savedSummary ? (
            <button type="button" className="primary-button" onClick={() => createMinutesDocument(savedTranscript.id)}>회의록 문서로 변환</button>
          ) : null}
          {phase === 'done' ? (
            <button type="button" className="ghost-button" onClick={resetComposer}>새로 녹음</button>
          ) : null}
        </div>
      </div>

      {statusMessage ? <p className="banner" role="status">{statusMessage}</p> : null}
      {errorMessage ? <p className="banner is-error" role="alert">{errorMessage}</p> : null}

      {savedAudio || savedTranscript || savedSummary ? (
        <div className="meeting-result">
          <h3>저장된 파일</h3>
          <div className="meeting-actions">
            {savedAudio ? (
              <button type="button" className="ghost-button" onClick={() => onOpenDocument(savedAudio)}>녹음 열기</button>
            ) : null}
            {savedTranscript ? (
              <button type="button" className="ghost-button" onClick={() => onOpenDocument(savedTranscript)}>받아쓰기 열기</button>
            ) : null}
            {savedSummary ? (
              <button type="button" className="ghost-button" onClick={() => onOpenDocument(savedSummary)}>회의록 열기</button>
            ) : null}
          </div>
          {sessionFolder ? (
            <div className="meeting-move">
              <p>저장 위치: {sessionLocationLabel(sessionFolder, folderOptions)}</p>
              <label className="field">
                <span>옮길 폴더</span>
                <select
                  value={moveFolderId == null ? '' : String(moveFolderId)}
                  disabled={isMoving}
                  onChange={(event) => setMoveFolderId(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">작업 공간 (최상위)</option>
                  {folderOptions
                    .filter((folder) => folder.id !== sessionFolder.id)
                    .map((folder) => (
                      <option key={folder.id} value={folder.id}>{folder.label}</option>
                    ))}
                </select>
              </label>
              <button type="button" className="ghost-button" onClick={moveSessionFolder} disabled={isMoving || !savedSummary}>
                {isMoving ? '옮기는 중…' : '다른 폴더로 옮기기'}
              </button>
            </div>
          ) : null}
          {transcriptText ? <pre className="meeting-transcript">{transcriptText}</pre> : null}
        </div>
      ) : null}
    </section>
  );
}

function sessionLocationLabel(folder, options) {
  if (!folder?.name) return '회의록 임시';
  if (folder.parentId == null) return `작업 공간 / ${folder.name}`;
  const parent = options.find((item) => item.id === folder.parentId);
  const parentLabel = parent?.label || parent?.name || '회의록 임시';
  return `${parentLabel} / ${folder.name}`;
}

function currentElapsed(session) {
  const pausedNow = session.pauseStartedAt ? Date.now() - session.pauseStartedAt : 0;
  return Math.max(0, Date.now() - session.startedAt - session.pausedMs - pausedNow);
}

function stopRecorder(session) {
  const recorder = session.recorder;
  if (recorder.state === 'inactive') {
    return Promise.resolve(new Blob(session.chunks, { type: session.mimeType }));
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error('녹음을 끝내지 못했습니다.'));
    }, 15000);
    recorder.addEventListener('stop', () => {
      window.clearTimeout(timer);
      resolve(new Blob(session.chunks, { type: session.mimeType }));
    }, { once: true });
    try {
      if (recorder.state === 'paused' && session.pauseStartedAt) {
        session.pausedMs += Date.now() - session.pauseStartedAt;
        session.pauseStartedAt = null;
      }
      recorder.requestData?.();
      recorder.stop();
    } catch (error) {
      window.clearTimeout(timer);
      reject(error);
    }
  });
}

function releaseSession(session) {
  if (!session) return;
  window.clearInterval(session.analyserTimer);
  if (session.audioContext) {
    session.audioContext.close().catch(() => {});
  }
  if (session.recorder && session.recorder.state !== 'inactive') {
    try {
      session.recorder.stop();
    } catch (error) {
      console.error('녹음기를 멈추지 못했습니다.', error);
    }
  }
  stopStream(session.stream);
  stopStream(session.microphoneStream);
  stopStream(session.displayStream);
}
