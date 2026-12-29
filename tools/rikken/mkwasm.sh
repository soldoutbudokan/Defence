#!/bin/bash
clang++ --target=wasm32 -nostdlib -ffreestanding -fno-exceptions -fno-rtti -std=c++20 -O3 -ffast-math -msimd128 -Wno-deprecated-enum-float-conversion -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=1048576 wasm.cpp -o ../../app/rikken/rikken.wasm && ls -la ../../app/rikken/rikken.wasm
