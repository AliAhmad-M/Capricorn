import 'dotenv/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../assets/voice-sfx');

const DEFAULT_MODEL = 's2.1-pro-free';
const DEFAULT_VOICE = 'fdef76c9b2e741119d817754bd8b5dd0';

const CLIPS = [
  { file: 'poke_1.mp3', text: '[surprised, playful] Hey!' },
  { file: 'poke_2.mp3', text: '[curious, surprised] Huh?' },
  { file: 'poke_3.mp3', text: '[giggling, playful] Hehe!' },
  { file: 'poke_4.mp3', text: '[delighted, surprised] Ooh!' },
  { file: 'poke_5.mp3', text: '[startled, playful] Whoa!' },
  { file: 'poke_6.mp3', text: '[playfully indignant, surprised] What?!' },
  { file: 'poke_hard_1.mp3', text: '[playfully annoyed, loud] Stop!' },
  { file: 'poke_hard_2.mp3', text: '[startled, indignant] Hey!' },
  { file: 'poke_hard_3.mp3', text: '[wincing, startled] Ow!' },
  { file: 'poke_hard_4.mp3', text: '[flustered, playful] Easy!' },
  { file: 'pat_1.mp3', text: '[giggling, warm] Hehe, nice!' },
  { file: 'pat_2.mp3', text: '[warm, delighted, smiling] Aww, thanks!' },
  { file: 'pat_3.mp3', text: '[happy, cheerful] Ooh, nice!' },
  { file: 'pat_4.mp3', text: '[soft, contented, smiling] Mmm, okay!' },
  { file: 'pat_5.mp3', text: '[giggling, playful, happy] Hehe!' },
  { file: 'pat_6.mp3', text: '[warm, giggling] Aww, hehe!' },
  { file: 'toss_1.mp3', text: '[startled, excited] Whoa!' },
  { file: 'toss_2.mp3', text: '[excited, laughing, gleeful] Weeeee!' },
  { file: 'toss_3.mp3', text: '[surprised, shouting playfully] Heyyy!' },
  { file: 'bounce_1.mp3', text: '[wincing, startled] Ow!' },
  { file: 'bounce_2.mp3', text: '[gasping, startled] Oof!' },
  { file: 'bounce_3.mp3', text: '[surprised, breathless] Whoa!' },
  { file: 'bounce_4.mp3', text: '[yelping, startled] Ack!' },
  { file: 'bounce_5.mp3', text: '[wincing, playful] Oww!' },
  { file: 'dizzy_1.mp3', text: '[dizzy, breathless] Whoa, dizzy!' },
  { file: 'dizzy_2.mp3', text: '[flustered, dizzy, laughing] Hey, stop shaking me!' },
  { file: 'dizzy_3.mp3', text: "[dizzy, disoriented] Everything's spinning!" },
  { file: 'dizzy_4.mp3', text: '[breathless, playfully panicked] Whoa, slow down!' },
  { file: 'dizzy_5.mp3', text: '[dizzy, giggling, breathless] Okay, okay, dizzy now!' },
  { file: 'konami_1.mp3', text: '[excited, cheering, overjoyed] Yayyy!' },
  { file: 'konami_2.mp3', text: '[gleeful, excited, cheerful] Yipeee!' },
  { file: 'konami_3.mp3', text: '[cheering, energetic, ecstatic] Woohoo!' },
  { file: 'konami_4.mp3', text: '[hyped, excited, triumphant] Heck yeah!' },
  { file: 'konami_5.mp3', text: "[pumped up, cheering, excited] Let's gooo!" },
  { file: 'konami_6.mp3', text: '[giggling, excited, delighted] Hehe, awesome!' },
];

async function synthesize(text, apiKey, voiceId, model) {
  const response = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      model,
    },
    body: JSON.stringify({
      text,
      reference_id: voiceId,
      format: 'mp3',
    }),
  });

  if (!response.ok) {
    throw new Error(`Fish Audio HTTP ${response.status}: ${await response.text()}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const apiKey = (process.env.FISH_AUDIO_API_KEY || '').trim();
  const voiceId = (process.env.FISH_AUDIO_VOICE_ID || DEFAULT_VOICE).trim();
  const model = (process.env.FISH_AUDIO_TTS_MODEL || DEFAULT_MODEL).trim();
  const force = process.argv.includes('--force');

  if (!apiKey) {
    console.error('FISH_AUDIO_API_KEY is required in .env to generate voice SFX clips.');
    process.exit(1);
  }

  await fs.mkdir(OUT_DIR, { recursive: true });

  for (const clip of CLIPS) {
    const outPath = path.join(OUT_DIR, clip.file);
    if (!force) {
      try {
        const stat = await fs.stat(outPath);
        if (stat.size > 0) {
          console.log(`skip  ${clip.file} (${stat.size} bytes)`);
          continue;
        }
      } catch {
        // file does not exist yet
      }
    }

    const buf = await synthesize(clip.text, apiKey, voiceId, model);
    await fs.writeFile(outPath, buf);
    console.log(`saved ${clip.file} (${buf.length} bytes)`);
  }

  console.log('Done generating Capri voice SFX clips.');
}

main().catch(error => {
  console.error('Failed to generate voice SFX:', error.message);
  process.exit(1);
});
