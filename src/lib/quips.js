// The narrator's personality: a cheeky, quick-witted British game-show host who
// roasts the players. Lines are picked at random so repeat strikes don't sound canned.

const any = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Shouted the moment a strike lands (keep it short: the siren is still going). */
export const strikeAlert = () =>
  any([
    'Ooh! We have a strike!',
    'Phones down, eyes up! Somebody just got got!',
    'Strike confirmed! Put your drinks down, this is important.',
    'Ding ding ding! Somebody has been very naughty.',
    'Oh, this is delicious. A strike!',
    'Attention, please! A crime has been committed!',
    'Hold everything! We have evidence!',
  ]);

/** Said over the attacker vs. target screen. */
export const strikeRoast = (A, T) =>
  any([
    `${A} just got ${T}. ${T}, darling, you had one job.`,
    `${A} strikes ${T}! Smooth as butter. Suspicious, slippery butter.`,
    `${T}, you walked right into that. ${A} thanks you for your cooperation.`,
    `Well, well. ${A} has struck ${T}. Somebody check on ${T}'s pride.`,
    `${A} got ${T}! Let's all pretend we saw that coming.`,
    `${T} has been struck by ${A}. A moment of silence... okay, that's enough.`,
    `${A}, you absolute menace. ${T} never stood a chance.`,
    `Oh, ${T}. Sweet, trusting ${T}. ${A} got you.`,
    `${A} on ${T}! Ruthless. I love it. Do it again.`,
    `And ${T} goes down! ${A} makes it look easy. It isn't. Probably.`,
  ]);

/** Said when a player falls. */
export const fallenLine = (P) =>
  any([
    `${P} has fallen! Gone, but honestly? Not that missed.`,
    `Farewell, ${P}! Your phone is now a very expensive paperweight.`,
    `${P} is out! Please hand in your dignity at the door.`,
    `And just like that... ${P} is no more. Tragic. Anyway!`,
    `${P} has fallen. Pour one out. Actually, don't. We need those drinks.`,
    `Rest in peace, ${P}. You were... certainly in this game.`,
    `${P} has been eliminated! Spectating is a lovely hobby too.`,
  ]);

export const huntOverLine = () =>
  any(['The hunt is over! Phones down, eyes on me!', 'And that... is the game! Everybody stop lying to each other.', 'It is finished! Put the plates down.']);

export const victorLine = (name) =>
  any([
    `Your champion... ${name}! Bow down, everyone. Or don't. Actually, do.`,
    `The victor is... ${name}! Try not to let it go to your head. Too late.`,
    `All hail ${name}! The most trustworthy-looking liar in the building.`,
    `${name} wins! Congratulations. Your friends will never trust you again.`,
  ]);

// A strike is contested on the big screen.
export const contestLine = (T, A) =>
  any([
    `Objection! ${T} says that strike doesn't count. Host, the floor is yours.`,
    `Ooh, drama! ${T} is contesting ${A}'s strike. Let's hear it.`,
    `Hold everything. ${T} claims foul play. ${A}, explain yourself.`,
  ]);

export const undoneLine = (A, T) =>
  any([
    `Strike undone! ${T} lives to fight another day. ${A}, enjoy five minutes in the freezer. Then a hard task. Lovely.`,
    `Overruled! That strike doesn't count. ${A} is frozen for five minutes, and the next task is a hard one. Sorry, ${A}. Not sorry.`,
  ]);

export const upheldLine = (A, T) =>
  any([`The strike stands! Nice try, ${T}.`, `Denied! ${A}'s strike stays on the board. ${T}, accept your fate.`]);

// A strike would fell someone: the big screen holds the news for 20 seconds so they can object.
export const graceLine = (T) =>
  any([
    `Hold on. ${T}, that strike would finish you. You have twenty seconds to object. Speak now, or rest in peace.`,
    `Not so fast. ${T} gets twenty seconds to cry foul before we call it.`,
    `${T}, this could be the end. Twenty seconds. Was it done exactly as written? Think carefully.`,
  ]);

// The game-ending strike: last chance before the victor is crowned.
export const finalGraceLine = (T) =>
  any([
    `That could be the final strike. ${T}, you have twenty seconds to contest it before we crown anyone.`,
    `Champagne on ice, everyone. ${T} has twenty seconds to object first.`,
  ]);
