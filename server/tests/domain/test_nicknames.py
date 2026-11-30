# Author:      Wajid Ali Saleem Chaudhry
# Description: Tests for generated leaderboard nicknames (M1).

import re

from app.domain.nicknames import ADJECTIVES, ANIMALS, generate

# The users.leaderboard_nickname database check
FORMAT = re.compile(r"[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d{2}")


# The lowest and highest picks give the ends of each list
def test_generate_covers_the_whole_range():
    assert generate(lambda n: 0) == f"{ADJECTIVES[0]} {ANIMALS[0]} 100"
    assert generate(lambda n: n - 1) == (f"{ADJECTIVES[-1]} {ANIMALS[-1]} 999")


# Every word passes the database's format check
def test_every_word_fits_the_format():
    for adjective in ADJECTIVES:
        assert FORMAT.fullmatch(f"{adjective} Otter 100"), adjective
    for animal in ANIMALS:
        assert FORMAT.fullmatch(f"Calm {animal} 100"), animal


# No duplicates, so no name is likelier than another
def test_word_lists_have_no_repeats():
    assert len(set(ADJECTIVES)) == len(ADJECTIVES)
    assert len(set(ANIMALS)) == len(ANIMALS)


# The default random source also produces valid names
def test_generate_uses_secrets_by_default():
    assert all(FORMAT.fullmatch(generate()) for _ in range(50))
