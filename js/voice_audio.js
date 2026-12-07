// MP3を読み、再生できる長さが分かってから編集内容へ反映する。
(function (MM) {
  'use strict';
  // lib/core/motion/motion_durations.dart: MotionDurations.modVoiceMetadataTimeout。
  const METADATA_TIMEOUT_MS = 15000;
  async function read(file) {
    if (!/\.mp3$/i.test(file.name)) throw new Error('MP3の音声を選んでください');
    if (!file.size) throw new Error('空の音声ファイルです');
    const url = URL.createObjectURL(file);
    try {
      const duration = await new Promise((resolve, reject) => {
        const audio = new Audio(); let timer, settled = false;
        const finish = (error) => {
          if (settled) return; settled = true;
          clearTimeout(timer);
          const duration = audio.duration;
          audio.onloadedmetadata = null; audio.onerror = null;
          audio.removeAttribute?.('src'); audio.load?.();
          if (error) reject(error); else resolve(duration);
        };
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) && audio.duration > 0 ? null : new Error('音声の長さを読めません。MP3として書き出し直してください'));
        audio.onerror = () => finish(new Error('再生できるMP3ではありません。音声を書き出し直してください'));
        timer = setTimeout(() => finish(new Error('音声の読み込みが終わりませんでした。別のMP3で試してください')), METADATA_TIMEOUT_MS);
        try { audio.src = url; } catch (error) { finish(error); }
      });
      if (duration > 10) throw new Error('音声は1本10秒以内にしてください。短い台詞に分けて複数追加できます');
      return { url, duration };
    } catch (error) { URL.revokeObjectURL(url); throw error; }
  }
  MM.voiceAudio = { read, METADATA_TIMEOUT_MS };
})(window.MM = window.MM || {});
