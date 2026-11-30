# Author:      Wajid Ali Saleem Chaudhry
# Description: Generated leaderboard nicknames (compliance M1). Players
#              never type one, so no name can identify or offend.

import secrets
from collections.abc import Callable

# Every pairing must read as harmless: no words about bodies, health,
# ability, looks or origin
ADJECTIVES = (  # noqa: SIM905
    "Amber Autumn Azure Blue Bold Breezy Bright Brisk Calm Cheerful Clear "
    "Clever Cobalt Copper Coral Cosmic Crimson Curious Daring Dawn Eager "
    "Early Emerald Gentle Golden Green Happy Hazel Indigo Ivory Jade "
    "Jolly Keen Kind Lively Lucky Lunar Maple Mellow Merry Misty Noble "
    "Olive Patient Quick Quiet Rapid Rosy Ruby Rustic Sage Scarlet Silver "
    "Sleek Snowy Solar Steady Sunny Swift Teal Tidy Vivid Witty Zesty"
).split()
ANIMALS = (  # noqa: SIM905
    "Albatross Alpaca Antelope Badger Beaver Bison Bobcat Caribou Cheetah "
    "Condor Cormorant Cougar Coyote Crane Curlew Dolphin Dormouse Eagle "
    "Egret Falcon Ferret Finch Fox Gazelle Gecko Gibbon Giraffe Hare Hawk "
    "Hedgehog Heron Ibex Jackdaw Jaguar Kestrel Kingfisher Koala Lark "
    "Lemur Leopard Lynx Magpie Marmot Marten Meerkat Narwhal Ocelot Orca "
    "Osprey Otter Owl Panda Pelican Penguin Puffin Quail Raven Robin "
    "Salmon Seal Sparrow Starling Stoat Swan Tapir Tern Tiger Toucan "
    "Turtle Vole Walrus Wombat Wren Yak"
).split()
# Numbers run 100-999, so every nickname has three digits
FIRST_NUMBER = 100
NUMBER_COUNT = 900


# A random "Adjective Animal 123"; below(n) returns 0..n-1
def generate(below: Callable[[int], int] = secrets.randbelow) -> str:
    adjective = ADJECTIVES[below(len(ADJECTIVES))]
    animal = ANIMALS[below(len(ANIMALS))]
    return f"{adjective} {animal} {FIRST_NUMBER + below(NUMBER_COUNT)}"
