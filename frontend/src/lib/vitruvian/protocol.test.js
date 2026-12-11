// Frame encoding and telemetry decoding against byte sequences from the references.
//
// Goldens: Cable-4-Vitruvian clean-ui/src/commonTest/kotlin/nl/nielsnotsmurf/cleanui/trainer/
// TrainerProtocolTest.kt (MIT), "golden bytes captured from the app's ProtocolBuilder". Note that
// its cases labelled "PUMP 5", "TUT 5", "TUT_BEAST 5" and "ECCENTRIC_ONLY 5" really build OLD_SCHOOL
// unlimited frames, so they are used here only as the Old School unlimited golden.
// Init/LED preset bytes also appear in workoutmachineappfree protocol.js buildInitPreset.
import { describe, it, expect } from 'vitest'
import {
  programFrame, echoFrame, resetFrame, initFrame, initPresetFrame, releaseFrame, officialStopFrame, testerStartFrame, testerStopFrame,
  parseSample, parseReps, toHex, fromHex, encodedKgPerCable, PROTOCOL_LIMITS, STATUS,
} from './protocol.ts'

// TrainerProtocolTest.kt programFramesMatchTheApp. [mode, reps, unlimited, kg, progression, hex]
const PROGRAM_GOLDENS = [
  ['oldSchool', 10, false, 20.0, 0.0, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff00000000000000000000f0410000a04100000000'],
  ['oldSchool', 8, false, 12.5, 1.5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff00000000000000000000a841000030410000c03f'],
  ['oldSchool', 5, true, 33.3, -2.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff00000000000000003333354233330d42000000c0'],
  ['oldSchool', 12, true, 7.0, 0.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff0000000000000000000088410000e04000000000'],
  ['pump', 10, false, 20.0, 0.0, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050003200c20100002041f40158020000484244fddafd0000803f9cffceff0000803f000000000000f0410000a04100000000'],
  ['pump', 8, false, 12.5, 1.5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050003200c20100002041f40158020000484244fddafd0000803f9cffceff0000803f000000000000a841000030410000c03f'],
  ['pump', 12, true, 7.0, 0.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050003200c20100002041f40158020000484244fddafd0000803f9cffceff0000803f00000000000088410000e04000000000'],
  ['tut', 10, false, 20.0, 0.0, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa005000fa005e010000e040c2015802000048427cfc44fd00008c429cffceff00006041000000000000f0410000a04100000000'],
  ['tut', 8, false, 12.5, 1.5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa005000fa005e010000e040c2015802000048427cfc44fd00008c429cffceff00006041000000000000a841000030410000c03f'],
  ['tut', 12, true, 7.0, 0.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa005000fa005e010000e040c2015802000048427cfc44fd00008c429cffceff0000604100000000000088410000e04000000000'],
  ['tutBeast', 10, false, 20.0, 0.0, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050009600fa000000e0405e01c201000048427cfc44fd00008c429cffceff0000e041000000000000f0410000a04100000000'],
  ['tutBeast', 8, false, 12.5, 1.5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050009600fa000000e0405e01c201000048427cfc44fd00008c429cffceff0000e041000000000000a841000030410000c03f'],
  ['tutBeast', 12, true, 7.0, 0.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050009600fa000000e0405e01c201000048427cfc44fd00008c429cffceff0000e04100000000000088410000e04000000000'],
  ['eccentricOnly', 10, false, 20.0, 0.0, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500032002602000048428a02ee02000020417cfc44fd00008c429cffceff0000a041000000000000f0410000a04100000000'],
  ['eccentricOnly', 8, false, 12.5, 1.5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500032002602000048428a02ee02000020417cfc44fd00008c429cffceff0000a041000000000000a841000030410000c03f'],
  ['eccentricOnly', 12, true, 7.0, 0.0, '04000000ff0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500032002602000048428a02ee02000020417cfc44fd00008c429cffceff0000a04100000000000088410000e04000000000'],
]

// TrainerProtocolTest.kt echoFramesMatchTheApp. [level, warmup, reps, unlimited, eccentric%, hex]
const ECHO_GOLDENS = [
  ['hard', 3, 10, false, 75, '4e000000030a00004b003200cdcccc3d0000803f00004842000000000000c8c2'],
  ['hard', 2, 6, true, 150, '4e00000002ff000096003200cdcccc3d0000803f00004842000000000000c8c2'],
  ['hard', 3, 8, true, 0, '4e00000003ff000000003200cdcccc3d0000803f00004842000000000000c8c2'],
  ['harder', 3, 10, false, 75, '4e000000030a00004b003200cdcccc3d0000a03f00002042000000000000c8c2'],
  ['harder', 2, 6, true, 150, '4e00000002ff000096003200cdcccc3d0000a03f00002042000000000000c8c2'],
  ['hardest', 3, 10, false, 75, '4e000000030a00004b003200cdcccc3d4260d53f0000f041000000000000c8c2'],
  ['hardest', 2, 6, true, 150, '4e00000002ff000096003200cdcccc3d4260d53f0000f041000000000000c8c2'],
  ['epic', 3, 10, false, 75, '4e000000030a00004b003200cdcccc3ddf4f554000007041000000000000c8c2'],
  ['epic', 3, 8, true, 0, '4e00000003ff000000003200cdcccc3ddf4f554000007041000000000000c8c2'],
]

describe('program frame (0x04, 96 bytes)', () => {
  for (const [mode, reps, unlimited, kg, prog, hex] of PROGRAM_GOLDENS) {
    it(`matches Cable's golden for ${mode} ${reps}${unlimited ? ' unlimited' : ''} ${kg} kg prog ${prog}`, () => {
      const f = programFrame({ mode, reps, warmupReps: 3, unlimited, kgPerCable: kg, progressionKg: prog })
      expect(f.length).toBe(96)
      expect(toHex(f)).toBe(hex)
    })
  }

  it('puts kg per cable at 0x58 and kg + 10 at 0x54, little-endian floats', () => {
    const f = programFrame({ mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 5 })
    const v = new DataView(f.buffer)
    expect(v.getFloat32(0x58, true)).toBe(5)
    expect(v.getFloat32(0x54, true)).toBe(15)
    expect(v.getFloat32(0x5c, true)).toBe(0)
    expect(f[4]).toBe(13) // reps + warm-up
  })

  it("follows Cable on progression: a negative value RAISES the encoded load (UNVERIFIED)", () => {
    expect(encodedKgPerCable(33.3, -2)).toBeCloseTo(35.3, 5)
    expect(encodedKgPerCable(20, 0)).toBe(20)
  })

  it('refuses bad input instead of encoding it', () => {
    const base = { mode: 'oldSchool', reps: 10, warmupReps: 3, kgPerCable: 20 }
    for (const bad of [
      { kgPerCable: NaN }, { kgPerCable: Infinity }, { kgPerCable: -1 }, { kgPerCable: 100.5 },
      { reps: 0 }, { reps: 31 }, { reps: 2.5 }, { warmupReps: 0 }, { warmupReps: 4 },
      { progressionKg: 3.5 }, { progressionKg: NaN },
      { kgPerCable: 99, progressionKg: -2 }, // encoded 101 kg
      { mode: 'bogus' },
    ]) {
      expect(() => programFrame({ ...base, ...bad }), JSON.stringify(bad)).toThrow(RangeError)
    }
    expect(PROTOCOL_LIMITS.maxKgPerCable).toBe(100)
  })

  it('accepts the exact 100 kg ceiling', () => {
    expect(() => programFrame({ mode: 'oldSchool', reps: 1, warmupReps: 1, kgPerCable: 100 })).not.toThrow()
  })
})

describe('echo frame (0x4E, 32 bytes)', () => {
  for (const [level, warmupReps, reps, unlimited, eccentricPct, hex] of ECHO_GOLDENS) {
    it(`matches Cable's golden for ${level} ${warmupReps}/${reps}/${eccentricPct}${unlimited ? ' unlimited' : ''}`, () => {
      const f = echoFrame({ level, warmupReps, reps, unlimited, eccentricPct })
      expect(f.length).toBe(32)
      expect(toHex(f)).toBe(hex)
    })
  }

  it('refuses eccentric over 150 %, fractional percents and unknown levels', () => {
    const base = { level: 'hard', warmupReps: 3, reps: 10, eccentricPct: 75 }
    expect(() => echoFrame({ ...base, eccentricPct: 151 })).toThrow(RangeError)
    expect(() => echoFrame({ ...base, eccentricPct: 75.5 })).toThrow(RangeError)
    expect(() => echoFrame({ ...base, level: 'insane' })).toThrow(RangeError)
    expect(() => echoFrame({ ...base, reps: 0 })).toThrow(RangeError)
  })
})

describe('small commands', () => {
  // TrainerProtocolTest.kt smallCommandsMatchTheApp; workoutmachineappfree protocol.js buildInitCommand.
  it('reset/release is 0A 00 00 00 (both references)', () => {
    expect(toHex(resetFrame())).toBe('0a000000')
    expect(toHex(releaseFrame())).toBe('0a000000')
  })
  it('init and the 34-byte init preset (LED pink, 0.4) match both references', () => {
    // TrainerProtocolTest.kt smallCommandsMatchTheApp; workoutmachineappfree protocol.js
    // buildInitCommand / buildInitPreset carry the same bytes.
    expect(toHex(initFrame())).toBe('0a000000')
    expect(toHex(initPresetFrame())).toBe('110000000000000000000000cdcccc3eff004cff238cff8c8cff004cff238cff8c8c')
    expect(initPresetFrame().length).toBe(34)
  })
  it("keeps Cable's unused commands for the test checklist (UNVERIFIED)", () => {
    expect(toHex(officialStopFrame())).toBe('5000')
    expect(toHex(testerStartFrame())).toBe('03000000')
    expect(toHex(testerStopFrame())).toBe('05000000')
  })
})

describe('telemetry', () => {
  it("parses the sample the way Cable's test does (signed mm, kg, status)", () => {
    // TrainerProtocolTest.kt parsesSamplesAndReps: ticks 70000, posA -12.3 mm, loadA 25.5 kg,
    // posB 456.7 mm, loadB 0.5 kg, status 0x8000.
    const s = parseSample(fromHex('70110100 85ff 0000 f609 d711 0000 3200 0080'))
    expect(s).not.toBeNull()
    expect(s.ticks).toBe(70000)
    expect(s.positionA).toBe(Math.fround(-12.3))
    expect(s.loadA).toBe(Math.fround(25.5))
    expect(s.positionB).toBe(Math.fround(456.7))
    expect(s.loadB).toBe(Math.fround(0.5))
    expect(s.status).toBe(STATUS.DELOAD_OCCURRED)
    expect(s.deloadOccurred).toBe(true)
    expect(s.deloadWarn).toBe(false)
  })

  it('reads status as 0 on a 16-byte sample and null under 16', () => {
    expect(parseSample(new Uint8Array(16)).status).toBe(0)
    expect(parseSample(new Uint8Array(15))).toBeNull()
  })

  it('parses a sample inside a larger buffer (byteOffset)', () => {
    const big = new Uint8Array(40)
    big.set(fromHex('70110100 85ff 0000 f609 d711 0000 3200 0080'), 8)
    expect(parseSample(big.subarray(8, 26)).positionA).toBe(Math.fround(-12.3))
  })

  it("parses the 24-byte reps frame (Cable's test bytes)", () => {
    const b = new Uint8Array(24)
    b[0] = 5; b[4] = 4; b[16] = 3; b[20] = 2; b[11] = 0x3f; b[10] = 0x80
    expect(parseReps(b)).toEqual({ up: 5, down: 4, rangeTop: 1, rangeBottom: 0, romCount: 3, setCount: 2, isLegacy: false })
  })

  it('parses the legacy 6-byte reps frame from bytes 0 and 4', () => {
    expect(parseReps(Uint8Array.of(7, 0, 0, 0, 6, 0))).toEqual({ up: 7, down: 6, rangeTop: 0, rangeBottom: 0, romCount: 0, setCount: 0, isLegacy: true })
    expect(parseReps(new Uint8Array(5))).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// The frames the trainer screen sends, per mode, byte for byte against workoutmachineappfree, the
// reference Michael has run on his own machine (Vee_0000BC2C_1A519140, Chrome on Mac, 12-09).
// The hex below is what its own builders return, run unmodified in Node:
//   program: protocol.js:49-119 buildProgramParams, profiles modes.js:86-169 getModeProfile, with
//     the params app.js:1245-1258 startProgram hands it (reps + 3 at 0x04, protocol.js:65;
//     effectiveKg = perCableKg + 10, app.js:1242; progression 0);
//   echo: protocol.js:122-168 buildEchoControl, levels modes.js:52-84 getEchoParams, warm-up 3
//     (app.js:1350); both written by device.js:318 / 340 (writeWithResponse).
// Where the case also exists in Cable's TrainerProtocolTest.kt it is the same hex (line given):
// both references agree on every frame the trainer sends.
const JS_PROGRAM = [
  // [mode, reps, kg per cable, hex, Cable TrainerProtocolTest.kt line or null]
  ['oldSchool', 10, 20, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff00000000000000000000f0410000a04100000000', 18],
  ['oldSchool', 8, 5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff0000000000000000000070410000a04000000000', null],
  ['oldSchool', 5, 2.5, '04000000080303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff0000000000000000000048410000204000000000', null],
  ['oldSchool', 12, 15, '040000000f0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500000001400000040404b00580200004842ecfa50fb0000c842fcfe92ff00000000000000000000c8410000704100000000', null],
  ['pump', 10, 20, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050003200c20100002041f40158020000484244fddafd0000803f9cffceff0000803f000000000000f0410000a04100000000', 22],
  ['pump', 8, 5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa0050003200c20100002041f40158020000484244fddafd0000803f9cffceff0000803f00000000000070410000a04000000000', null],
  ['tut', 10, 20, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa005000fa005e010000e040c2015802000048427cfc44fd00008c429cffceff00006041000000000000f0410000a04100000000', 26],
  ['tut', 8, 5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa005000fa005e010000e040c2015802000048427cfc44fd00008c429cffceff0000604100000000000070410000a04000000000', null],
  ['eccentricOnly', 10, 20, '040000000d0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500032002602000048428a02ee02000020417cfc44fd00008c429cffceff0000a041000000000000f0410000a04100000000', 34],
  ['eccentricOnly', 8, 5, '040000000b0303000000a0400000a04000000000fa00fa00c8001e000000a04000000000fa00fa00c8001e00fa00500032002602000048428a02ee02000020417cfc44fd00008c429cffceff0000a04100000000000070410000a04000000000', null],
]
const JS_ECHO = [
  // [level, reps, eccentric %, hex, Cable TrainerProtocolTest.kt line or null]
  ['hard', 10, 75, '4e000000030a00004b003200cdcccc3d0000803f00004842000000000000c8c2', 46],
  ['hard', 8, 100, '4e0000000308000064003200cdcccc3d0000803f00004842000000000000c8c2', null],
  // 150 %, the top every user may set (owner 2026-12-11): u16 0x0096 at 0x08.
  ['hard', 10, 150, '4e000000030a000096003200cdcccc3d0000803f00004842000000000000c8c2', null],
  ['harder', 10, 150, '4e000000030a000096003200cdcccc3d0000a03f00002042000000000000c8c2', null],
  ['harder', 10, 75, '4e000000030a00004b003200cdcccc3d0000a03f00002042000000000000c8c2', 49],
  ['hardest', 5, 50, '4e0000000305000032003200cdcccc3d4260d53f0000f041000000000000c8c2', null],
  ['epic', 10, 75, '4e000000030a00004b003200cdcccc3ddf4f554000007041000000000000c8c2', 55],
]

describe('the trainer frames match workoutmachineappfree byte for byte (warm-up 3, progression 0)', () => {
  for (const mode of ['oldSchool', 'pump', 'tut', 'eccentricOnly']) {
    it(`${mode}: protocol.js:49-119 + modes.js getModeProfile`, () => {
      const cases = JS_PROGRAM.filter(c => c[0] === mode)
      expect(cases.length).toBeGreaterThan(0)
      for (const [, reps, kg, hex, cableLine] of cases) {
        expect(toHex(programFrame({ mode, reps, warmupReps: 3, kgPerCable: kg, progressionKg: 0 })), `${mode} ${reps} x ${kg}`).toBe(hex)
        if (cableLine) expect(PROGRAM_GOLDENS.find(g => g[0] === mode && g[1] === reps && g[3] === kg && !g[2] && g[4] === 0)?.[5], `Cable TrainerProtocolTest.kt:${cableLine}`).toBe(hex)
      }
    })
  }

  it('echo, every level: protocol.js:122-168 + modes.js:52-84', () => {
    for (const [level, reps, ecc, hex, cableLine] of JS_ECHO) {
      expect(toHex(echoFrame({ level, warmupReps: 3, reps, eccentricPct: ecc })), `${level} ${reps} ${ecc}%`).toBe(hex)
      if (cableLine) expect(ECHO_GOLDENS.find(g => g[0] === level && g[2] === reps && !g[3] && g[4] === ecc)?.[5], `Cable TrainerProtocolTest.kt:${cableLine}`).toBe(hex)
    }
  })

  it('stop and connect: device.js:270-279 sends 0A 00 00 00 (protocol.js:4-6); connect adds the init preset (protocol.js:9-46)', () => {
    expect(toHex(releaseFrame())).toBe('0a000000')
    expect(toHex(initPresetFrame())).toBe('110000000000000000000000cdcccc3eff004cff238cff8c8cff004cff238cff8c8c')
  })
})
