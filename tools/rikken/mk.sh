clang++ -std=c++20 -O3 -march=native -ffast-math -Wno-deprecated-enum-float-conversion duel.cpp -o duel -lpthread 2>&1 | grep -E "error"
