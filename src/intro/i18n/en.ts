/** English texts of the intro animation. */
export const en = {
  title: 'Make your own adventure',
  /** Written in the other language, because it switches to that one. */
  switchLanguage: 'Česky',
  play: 'Play',
  pause: 'Pause',
  replay: 'Play again',
  time: 'Time in the animation',
  makeOwn: 'Make an adventure',
  playSample: 'Play The Goblin Cave',
  allAdventures: 'All adventures',

  capBook: 'A gamebook is a story where you decide what happens next.',
  capMap: 'Here you can make your own. Every page is a box on a map.',
  capWrite: 'Write what happens on the page…',
  capPicture: '…and add a picture.',
  capChoice: 'Pull out an arrow to make a choice.',
  capMore: 'Add more pages, fights, treasures and endings.',
  capBlocks: 'Snap blocks together to make rules.',
  capPlay: 'Press Play, and it is a real game.',
  capFight: 'Roll the dice, beat the goblin…',
  capCrown: '…and bring back the crown!',
  capEnd: 'It all works in your browser, with nothing to install.',

  bookTitle: 'The Goblin Cave',
  bookText: 'You stand in front of a dark cave.',
  bookChoice1: 'If you go in, turn to page',
  bookChoice2: 'If you run home, turn to page',

  pageCave: 'The cave',
  pageFork: 'The fork',
  pageForest: 'The forest',
  pageGoblin: 'The goblin',
  pagePit: 'The pit',
  pageWolf: 'The wolf',
  pageCrown: 'The crown',
  pageChest: 'The chest',
  pageCage: 'The cage',

  /** The editor's own Play button. */
  playGame: 'Play',
  whatHappens: 'What happens here?',
  caveText: 'You stand in front of a dark cave. It smells of smoke.',
  picture: 'Picture',
  goIn: 'Go in',

  lightTorch: 'Light the torch and go in',
  inTheDark: 'Feel your way in the dark',
  onlyIf: 'This choice can be picked only if',
  has: 'has',
  torch: 'Torch',
  locked: 'You need a torch.',

  you: 'You',
  goblin: 'Goblin',
  rollDice: 'Roll the dice',
  goblinBeaten: 'The goblin is beaten!',
  victory: 'You have the crown!',
  victoryText: 'The whole village celebrates.',
  endTitle: 'What will your story be?',
};

export type Messages = Record<keyof typeof en, string>;
