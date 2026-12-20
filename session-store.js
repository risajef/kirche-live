import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sessionTitle } from './session-title.js';

export function openSessions(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (process.platform !== 'win32') chmodSync(path, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, source TEXT NOT NULL, created INTEGER NOT NULL,
      updated INTEGER NOT NULL, languages TEXT NOT NULL DEFAULT '[]', title TEXT
    );
    CREATE TABLE IF NOT EXISTS clips (
      session TEXT NOT NULL REFERENCES sessions(id), idx INTEGER NOT NULL,
      audio BLOB NOT NULL, seconds REAL NOT NULL, caption TEXT, characters INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session, idx)
    );
    CREATE TABLE IF NOT EXISTS speech (
      session TEXT NOT NULL, idx INTEGER NOT NULL, language TEXT NOT NULL, audio BLOB NOT NULL, type TEXT NOT NULL,
      PRIMARY KEY (session, idx, language), FOREIGN KEY (session, idx) REFERENCES clips(session, idx)
    );
  `);
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(column => column.name === 'title')) {
    db.exec('ALTER TABLE sessions ADD COLUMN title TEXT');
  }
  const sessionFields = `
    SELECT sessions.*, COUNT(clips.idx) AS clips, COALESCE(MAX(clips.idx) + 1, 0) AS nextIndex,
      COALESCE(SUM(clips.seconds), 0) AS seconds, COALESCE(SUM(clips.characters), 0) AS characters
    FROM sessions LEFT JOIN clips ON clips.session = sessions.id
  `;
  const get = db.prepare(sessionFields + ' WHERE sessions.id = ? GROUP BY sessions.id');
  const list = db.prepare(sessionFields + ' GROUP BY sessions.id ORDER BY updated DESC, id');
  const insert = db.prepare('INSERT INTO sessions (id, source, created, updated, title) VALUES (?, ?, ?, ?, ?)');
  const add = db.prepare('INSERT OR IGNORE INTO clips (session, idx, audio, seconds) VALUES (?, ?, ?, ?)');
  const finish = db.prepare('UPDATE clips SET caption = ?, characters = ? WHERE session = ? AND idx = ?');
  const touch = db.prepare('UPDATE sessions SET updated = ? WHERE id = ?');
  const saveLanguages = db.prepare('UPDATE sessions SET languages = ? WHERE id = ?');
  const getAudio = db.prepare('SELECT audio FROM clips WHERE session = ? AND idx = ?');
  const getCaption = db.prepare('SELECT caption FROM clips WHERE session = ? AND idx = ?');
  const transcript = db.prepare('SELECT idx, caption, length(audio) > 0 AS hasAudio FROM clips WHERE session = ? ORDER BY idx');
  const recent = db.prepare('SELECT idx, caption, length(audio) > 0 AS hasAudio FROM clips WHERE session = ? ORDER BY idx DESC LIMIT 40');
  const getSpeech = db.prepare('SELECT audio, type FROM speech WHERE session = ? AND idx = ? AND language = ?');
  const hasSpeech = db.prepare('SELECT 1 AS available FROM speech WHERE session = ? LIMIT 1');
  const addSpeech = db.prepare('INSERT OR IGNORE INTO speech VALUES (?, ?, ?, ?, ?)');
  const metadata = row => row && { ...row, title: row.title ?? sessionTitle('Übersetzung', '', row.created),
    languages: JSON.parse(row.languages) };
  const captions = rows => rows.map(row => row.caption ? JSON.parse(row.caption) : {
    index: row.idx, text: '', translations: {}, requestedTargets: [], hasAudio: Boolean(row.hasAudio),
  });

  const archiveClips = db.prepare('SELECT idx, seconds, caption, characters FROM clips WHERE session = ? ORDER BY idx');
  const archiveSpeech = db.prepare('SELECT language, audio, type FROM speech WHERE session = ? AND idx = ? ORDER BY language');
  return {
    archiveClips: id => archiveClips.all(id),
    archiveSpeech: (id, index) => archiveSpeech.all(id, index),
    importArchive({ session, clips }) {
      const id = randomBytes(16).toString('hex');
      db.exec('BEGIN');
      try {
        insert.run(id, session.source, session.created, session.updated, session.title);
        saveLanguages.run(JSON.stringify(session.languages), id);
        for (const clip of clips) {
          add.run(id, clip.index, clip.audio, clip.seconds);
          finish.run(clip.caption ? JSON.stringify(clip.caption) : null, clip.characters, id, clip.index);
          for (const speech of clip.speech) addSpeech.run(id, clip.index, speech.language, speech.audio, speech.type);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return metadata(get.get(id));
    },
    create(source, title) {
      const id = randomBytes(16).toString('hex');
      const now = Date.now();
      insert.run(id, source, now, now, sessionTitle('Übersetzung', title, now));
      return metadata(get.get(id));
    },
    get: id => metadata(get.get(id)),
    list: () => list.all().map(metadata),
    addClip(id, index, audio, seconds) {
      const added = add.run(id, index, audio, seconds).changes;
      if (added) touch.run(Date.now(), id);
      return Boolean(added) || Buffer.from(getAudio.get(id, index).audio).equals(audio);
    },
    finishClip(id, index, caption, characters) {
      finish.run(caption ? JSON.stringify(caption) : null, characters, id, index);
    },
    languages: (id, codes) => saveLanguages.run(JSON.stringify(codes), id),
    audio: (id, index) => getAudio.get(id, index)?.audio,
    caption(id, index) {
      const value = getCaption.get(id, index)?.caption;
      return value ? JSON.parse(value) : undefined;
    },
    transcript: id => captions(transcript.all(id)),
    recent: id => captions(recent.all(id).reverse()),
    speech: (id, index, language) => getSpeech.get(id, index, language),
    hasSpeech: id => Boolean(hasSpeech.get(id)),
    saveSpeech: (id, index, language, result) => addSpeech.run(id, index, language, result.audio, result.type),
    close: () => db.close(),
  };
}
