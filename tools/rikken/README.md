# Rikken's AI

The table in the app (`app/js/ui/rikken.js`) asks `app/js/core/rikkenai.js` for every bid,
trump call and card. That loads two files made here: `app/rikken/rikken.wasm` (the engine) and
`app/rikken/brain.bin` (the networks). Nothing is fetched while playing, so it works offline.

## How it decides

1. Four small networks (bidding, naming trump, ordinary play, and piek/misère play) say how many
   points each choice is worth to that seat. They learned by playing against themselves, starting
   from nothing: `train.cpp`.
2. At the table that instinct is checked by looking ahead (`think.h`). The engine deals the unseen
   cards again many times, keeping deals that fit every bid and every card played so far, weighted
   by how likely the networks would have made those bids and plays. Each option is then played to
   the end in those deals, and the weaker options are dropped as it goes.

The engine is only given `viewOf(g, seat)`: the seat's own hand, the bids, the cards played, and
the open hand in open misère. `tests/unit/rikken.test.mjs` checks that hidden cards never reach it.

## Rebuild and measure

    ./mk.sh                                   # train and duel, needs clang++
    ./train new.bin 2 old.bin                 # two hours, carrying on from old.bin (optional)
    ./duel a.bin,n=60 b.bin,n=60 200 4 1      # two brains, 200 deals twice, 4 threads, seed 1
    node pack.mjs new.bin ../../app/rikken/brain.bin
    ./mkwasm.sh                               # after a change to rikken.h, think.h or wasm.cpp
    OLD=/path/to/RikkenGame ./match.sh 20 4 ../../app/rikken/brain.bin 60 750   # against the old "hardest"

    ./regret new.bin 300 4 1 n=0 n=60 n=200    # points lost per choice against a much deeper look
    node log.mjs 300 1 ../../app/rikken/brain.bin 0 1 > old.log && ./posterior new.bin old.log 9 up=1 up=0   # how well it guesses hidden cards

Every match plays each deal twice with the seats swapped, so card luck largely cancels.
