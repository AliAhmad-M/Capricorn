import type { ProactiveTrigger } from '../../shared/types';

export interface LocalLineContext {
  userName?: string;
  detail?: string;
}

const LOCAL_LINES: Record<ProactiveTrigger, readonly string[]> = {
  boot_greeting: [
    'Hey! Good to see ya again.',
    'Took ya long enough to wake me up, buddy!',
    'You opened me up and went quiet already?',
    'Alright, I’m awake! What are we playing today?',
    'Hey now, don’t just stare at me. Say hi!',
    'Missed me, {name}?',
  ],
  unlock: [
    'Welcome back! Missed you over here.',
    'Oh hey, there you are!',
    'Back already? Couldn’t stay away, huh?',
    'Finally back! Tell me what we’re doing next.',
    'Oh good, you’re back. I was getting lonely over here.',
  ],
  resume: [
    'Wakey wakey, {name}.',
    'Nap time’s over. What’s the play?',
    'Finally awake! Come on, let’s do something.',
    'Back from the dead, huh?',
  ],
  idle_return: [
    'Oh, you’re alive! Thought I lost you.',
    'Where’d you sneak off to, {name}?',
    'Finally moving that mouse again. Good boy.',
    'Ooh, you’re back. I was just about to poke around your files. Hehe.',
    'There you are. Thought you forgot about me.',
  ],
  bored_idle: [
    'I’m bored. You gonna do something, or just sit there?',
    'You’re being awfully quiet over there, {name}.',
    'Sitting here in silence is criminal, ya know.',
    'Psst. You gonna play with me, or am I just decoration?',
    'You really don’t want me getting bored. Hehe.',
    'Come on, give me something to do before I find my own fun.',
  ],
  late_night: [
    'Still awake? What’s keeping you up this late?',
    'Way past bedtime, {name}.',
    'Sleep is overrated anyway, right?',
    'Don’t fall asleep on your keyboard.',
  ],
  morning_greeting: [
    'Early start today, huh?',
    'You’re actually up early. Who are you and what’d you do with {name}?',
    'Coffee first, or straight into trouble?',
    'Morning! Bet I’m the best thing on your screen today.',
  ],
  long_session: [
    'You’ve been glued to that screen forever. Go stretch a little, {name}.',
    'Grab some water before you melt into that chair.',
    'Two hours straight and barely a word to me? Rude.',
    'Don’t forget to blink, buddy.',
  ],
  power_ac: [
    'Plugged back in. Good call, {name}.',
    'Finally feeding me real power. Good boy.',
    'Ah, wall power. Thought you were gonna let me starve.',
  ],
  power_battery: [
    'Going unplugged? Taking me somewhere fun?',
    'Off the leash, huh? Keep an eye on that charge.',
    'Unplugged already? Don’t let me die on you out there.',
  ],
  high_cpu: [
    'Whoa, your CPU is getting hammered. What are you running?',
    'Your fans sound like they’re about to take off, {name}.',
    'Whatever you’re running is eating your CPU alive.',
  ],
  high_ram: [
    'Your RAM is almost full. How many tabs are you hiding, {name}?',
    'Maybe close a few tabs before we choke.',
    'Barely any memory left over here. You’re a menace with those tabs.',
  ],
  game_launched: [
    'Ooh, {detail}! Go have some fun!',
    'Playing {detail}? Show me what you’ve got, {name}!',
    'Ooh, {detail}! I’ll be right here cheering you on.',
    'Sneaking into {detail} without telling me? Come on, let me watch!',
  ],
  app_launched: [
    'Opening {detail}? Look at you pretending to be productive.',
    'Working hard in {detail}, or hardly working?',
    '{detail} again? Thrilling stuff. Hehe.',
  ],
  random_banter: [
    'Psst. Wanna ditch what you’re doing and play something?',
    'Just felt like bothering you. Worked, didn’t it? Hehe.',
    'Be honest, are you actually working right now?',
    'You’re way too quiet. Makes me wanna start some chaos.',
    'Tell me a secret, {name}. I promise I’m terrible at keeping them.',
    'I’m watching you click around. Kinda entertaining, actually.',
  ],
};

function interpolateLine(template: string, context: LocalLineContext): string {
  const trimmedName = context.userName?.trim();
  const trimmedDetail = context.detail?.trim();
  const cleanName = trimmedName && trimmedName.length > 0 ? trimmedName : 'buddy';
  const cleanDetail = trimmedDetail && trimmedDetail.length > 0 ? trimmedDetail : 'that';
  return template.replace(/\{name\}/g, cleanName).replace(/\{detail\}/g, cleanDetail);
}

export class LocalLinePicker {
  private readonly recent: string[] = [];
  private readonly maxRecent: number;

  constructor(maxRecent = 18) {
    this.maxRecent = maxRecent;
  }

  pick(
    trigger: ProactiveTrigger,
    context: LocalLineContext = {},
    randomFn: () => number = Math.random
  ): string {
    const pool = LOCAL_LINES[trigger] ?? LOCAL_LINES.random_banter;
    const candidates = pool.filter(line => !this.recent.includes(line));
    const source = candidates.length > 0 ? candidates : pool;
    const idx = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * source.length);
    const chosen = source[idx] ?? pool[0]!;

    this.recent.push(chosen);
    if (this.recent.length > this.maxRecent) {
      this.recent.shift();
    }

    return interpolateLine(chosen, context);
  }
}

export function getLocalLinePool(trigger: ProactiveTrigger): readonly string[] {
  return LOCAL_LINES[trigger];
}
