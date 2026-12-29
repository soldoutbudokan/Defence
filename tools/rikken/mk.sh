#!/bin/bash
clang++ -std=c++20 -O3 -march=native -ffast-math -Wno-deprecated-enum-float-conversion duel.cpp -o duel -lpthread 2>&1 | grep -E "error"
clang++ -std=c++20 -O3 -march=native -ffast-math -Wno-deprecated-enum-float-conversion train.cpp -o train -lpthread
for x in regret posterior; do clang++ -std=c++20 -O3 -march=native -ffast-math -Wno-deprecated-enum-float-conversion $x.cpp -o $x -lpthread; done
