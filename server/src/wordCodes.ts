export const MAX_CODE_WORDS = 500

export const BUBBLE_CODES: string[] = [
  'amber', 'apricot', 'aqua', 'aquamarine', 'ash', 'asparagus', 'auburn', 'azure', 'beige', 'bisque',
  'black', 'blue', 'blush', 'bone', 'brass', 'bronze', 'brown', 'burgundy', 'camel', 'canary',
  'caramel', 'cardinal', 'cerise', 'cerulean', 'charcoal', 'chartreuse', 'chestnut', 'chocolate', 'cinnabar', 'cobalt',
  'copper', 'coral', 'crimson', 'cyan', 'denim', 'ebony', 'ecru', 'eggplant', 'emerald', 'fuchsia',
  'gold', 'goldenrod', 'grapefruit', 'graphite', 'gray', 'green', 'harlequin', 'heliotrope', 'indigo', 'ivory',
  'jade', 'jasmine', 'khaki', 'lagen', 'lava', 'lavender', 'lemon', 'lilac', 'lime', 'magenta',
  'mahogany', 'maroon', 'mauve', 'mustard', 'navy', 'ochre', 'olive', 'opal', 'orange', 'orchid',
  'peach', 'pearl', 'periwinkle', 'peru', 'pink', 'platinum', 'plum', 'pumpkin', 'purple', 'raisin',
  'raspberry', 'red', 'rose', 'rosy', 'ruby', 'sable', 'saffron', 'sage', 'salmon', 'sand',
  'sapphire', 'scarlet', 'sepia', 'sienna', 'silver', 'sky', 'slate', 'smalt', 'snow', 'steel',
  'stone', 'tan', 'tangelo', 'taupe', 'teal', 'thistle', 'titanium', 'tomato', 'topaz', 'turquoise',
  'ultramarine', 'umber', 'vanilla', 'verdigris', 'vermilion', 'violet', 'viridian', 'white', 'wine', 'yellow',
  'ant', 'ape', 'badger', 'bat', 'bear', 'beaver', 'bee', 'beetle', 'boar', 'bobcat',
  'buffalo', 'bull', 'butterfly', 'caribou', 'cat', 'chameleon', 'cheetah', 'chicken', 'chimpanzee', 'chinchilla',
  'cobra', 'cod', 'condor', 'cougar', 'cow', 'coyote', 'crab', 'crane', 'cricket', 'crocodile',
  'crow', 'cub', 'deer', 'dog', 'dolphin', 'donkey', 'dove', 'dragon', 'dragonfly', 'duck',
  'eagle', 'eel', 'elephant', 'elk', 'emu', 'falcon', 'ferret', 'finch', 'firefly', 'fish',
  'flamingo', 'fly', 'foal', 'fox', 'frog', 'gazelle', 'gecko', 'gerbil', 'gibbon', 'giraffe',
  'goat', 'goldfish', 'goose', 'gorilla', 'grasshopper', 'grayling', 'guinea', 'gull', 'hamster', 'hare',
  'hawk', 'hedgehog', 'heron', 'hippo', 'hornet', 'horse', 'hound', 'hummingbird', 'ibis', 'ichneumon',
  'iguana', 'impala', 'jackal', 'jaguar', 'jay', 'jellyfish', 'kangaroo', 'koala', 'lamb', 'lark',
  'lemur', 'leopard', 'lion', 'lizard', 'llama', 'lobster', 'locust', 'lynx', 'macaw', 'magpie',
  'manatee', 'mantis', 'marmot', 'marten', 'meadowlark', 'mink', 'mole', 'mongoose', 'monkey', 'moose',
  'moth', 'mouse', 'mule', 'muskrat', 'newt', 'nightingale', 'ocelot', 'octopus', 'opossum', 'orangutan',
  'orca', 'oriole', 'osprey', 'ostrich', 'otter', 'owl', 'ox', 'oyster', 'panda', 'pangolin',
  'panther', 'parrot', 'partridge', 'peacock', 'pegasus', 'pelican', 'penguin', 'perch', 'pheasant', 'pig',
  'pigeon', 'pika', 'piranha', 'platypus', 'pony', 'porcupine', 'possum', 'prairiedog', 'prawn', 'puffin',
  'puma', 'python', 'quail', 'quokka', 'rabbit', 'raccoon', 'rat', 'rattlesnake', 'raven', 'ray',
  'reindeer', 'rhino', 'robin', 'rooster', 'salamander', 'sardine', 'scallop', 'scorpion', 'seagull', 'seahorse',
  'seal', 'shark', 'sheep', 'shrew', 'shrimp', 'silkworm', 'skink', 'skunk', 'sloth', 'slug',
  'snail', 'snake', 'sparrow', 'spider', 'squid', 'squirrel', 'starling', 'stork', 'sturgeon', 'swallow',
  'swan', 'tapir', 'tarantula', 'termite', 'tern', 'tiger', 'toad', 'tortoise', 'toucan', 'trout',
  'tuna', 'turkey', 'turtle', 'viper', 'vole', 'vulture', 'wallaby', 'walrus', 'wasp', 'weasel',
  'whale', 'wildebeest', 'wolf', 'wolverine', 'wombat', 'woodpecker', 'worm', 'wren', 'yak', 'zebra',
  'zebu', 'acorn', 'alder', 'almond', 'anvil', 'anchor', 'apple', 'arrow', 'aspen', 'avocado',
  'bamboo', 'banana', 'banner', 'barley', 'basil', 'bay', 'bean', 'birch', 'biscuit', 'blade',
  'blossom', 'blueberry', 'boulder', 'branch', 'bread', 'brick', 'briar', 'bridge', 'broom', 'bubble',
  'bucket', 'bush', 'buttercup', 'cabbage', 'cactus', 'cake', 'canal', 'candle', 'canyon', 'carrot',
  'castle', 'cave', 'cedar', 'cherry', 'cliff', 'cloud', 'clover', 'coal', 'coast', 'coin',
  'cone', 'corn', 'cotton', 'cove', 'creek', 'crown', 'crystal', 'cupcake', 'current', 'currant',
  'daisy', 'dale', 'dam', 'dawn', 'desert', 'dew', 'diamond', 'dill', 'dome', 'drift',
  'dune', 'dusk', 'earth', 'east', 'edge', 'elder', 'elm', 'ember', 'fennel', 'fern',
  'field', 'fig', 'fir', 'flame', 'flint', 'flood', 'flour', 'flower', 'foam', 'fog',
  'forest', 'fort', 'fossil', 'frost', 'fruit', 'gale', 'garden', 'garlic', 'gate', 'gem',
  'geyser', 'ginger', 'glacier', 'glade', 'glen', 'glow', 'glove', 'gourd', 'grain', 'grape',
  'grassy', 'gravel', 'grove', 'gulf', 'gust', 'harbor', 'harvest', 'hazel', 'heath', 'herb',
  'hill', 'hive', 'hollow', 'honey', 'horn', 'hut', 'ice', 'ingot', 'island', 'isthmus',
  'marble', 'maple', 'marsh', 'meadow', 'melon', 'mesa', 'mint', 'mist', 'moon', 'moss',
  'mountain', 'mud', 'mushroom', 'nectarine', 'nest', 'north', 'oak', 'oasis', 'oat', 'ocean',
  'onion', 'ore', 'palm', 'peak', 'pear', 'peat', 'pecan', 'pepper', 'petal', 'pine',
]

function assertUnique(list: string[]): void {
  const seen = new Set<string>()
  for (const w of list) {
    const key = w.trim().toLowerCase()
    if (seen.has(key)) {
      throw new Error(`duplicate bubble code word: "${w}"`)
    }
    seen.add(key)
  }
}

assertUnique(BUBBLE_CODES)

export function bubbleCodeFor(index: number): string | undefined {
  if (index < 0 || index >= BUBBLE_CODES.length) return undefined
  return BUBBLE_CODES[index]
}

export function tokenFor(batchIdx: number, indexInBatch: number): string | undefined {
  const word = bubbleCodeFor(indexInBatch)
  if (!word) return undefined
  return `B${batchIdx}-${word}`
}
