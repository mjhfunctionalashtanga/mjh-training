/* The cases for api/tyc/practice-shape.js, shared by its node test
 * (api/test/tyc-practice-shape.test.js) and its vitest (frontend/src/lib/tyc-practice-shape.test.js),
 * so both runners hold it to the same answers. */

// [routine and workout names, exercise names done, markers]
export const MARKER_CASES = [
  [['Push day'], ['barbell bench press'], ['body']],
  [[], [], ['body']],
  [['Pranayama'], [], ['breathing']],
  [['Morning breath work'], ['Nadi Shodhana', 'Ujjayi breathing'], ['breathing']],
  [['Evening'], ['Kumbhaka holds'], ['breathing']],
  [['Meditation'], [], ['meditation']],
  [['Sit'], ['Mindfulness meditation 10 min'], ['meditation']],
  [['Pranayama and meditation'], ['Nadi shodhana', 'Seated meditation'], ['breathing', 'meditation']],
  [['Legs'], ['barbell full squat', 'Box breathing'], ['body', 'breathing']],
  [['Ashtanga practice'], [], ['body', 'breathing', 'meditation']],
  [['Mysore'], ['barbell bench press'], ['body', 'breathing', 'meditation']],
  [['Led Primary series'], [], ['body', 'breathing', 'meditation']],
  [['Marichyasana D · FRC prep (short)'], ['Hip Joint External Rotation PAILs & RAILs'], ['body']],
  // Every way TYC names an Ashtanga practice or class: all three.
  [['Led Primary'], [], ['body', 'breathing', 'meditation']],
  [['Led Intermediate'], [], ['body', 'breathing', 'meditation']],
  [['Led Advanced A'], [], ['body', 'breathing', 'meditation']],
  [['Led second series'], [], ['body', 'breathing', 'meditation']],
  [['Led Third Series'], [], ['body', 'breathing', 'meditation']],
  [['Led Ashtanga Primary'], [], ['body', 'breathing', 'meditation']],
  [['Led Half Primary'], [], ['body', 'breathing', 'meditation']],
  [['Led full primary series'], [], ['body', 'breathing', 'meditation']],
  [['Counted Half Primary'], [], ['body', 'breathing', 'meditation']],
  [['Counted led primary'], [], ['body', 'breathing', 'meditation']],
  [['Mysore Tuesday'], [], ['body', 'breathing', 'meditation']],
  [['Ashtanga class'], [], ['body', 'breathing', 'meditation']],
  [['Ashtanga series'], [], ['body', 'breathing', 'meditation']],
  [['Ashtanga primary series'], [], ['body', 'breathing', 'meditation']],
  [['Ashtanga Yoga practice'], [], ['body', 'breathing', 'meditation']],
  [['Primary series'], [], ['body', 'breathing', 'meditation']],
  [['Intermediate Series'], [], ['body', 'breathing', 'meditation']],
  [['Counted Primary'], [], ['body', 'breathing', 'meditation']],
  [['Counted class'], [], ['body', 'breathing', 'meditation']],
  [['Counted Ashtanga'], [], ['body', 'breathing', 'meditation']],
  [['Short form Ashtanga'], [], ['body', 'breathing', 'meditation']],
  [['Ashtanga short form'], [], ['body', 'breathing', 'meditation']],
  [['Short form primary'], [], ['body', 'breathing', 'meditation']],
  // A pose or "Ashtanga" in a drill's name, or the bare words, is not a practice.
  [['Ashtanga hip prep · FRC focus'], [], ['body']],
  [['Ashtanga practice prep · FRC focus'], [], ['body']],
  [['Ashtanga'], [], ['body']],
  [['Ashtanga warm-up'], ['barbell full squat'], ['body']],
  [['Counted breathing'], [], ['breathing']],
  [['Short hip session'], [], ['body']],
  [['Primary lifts'], ['barbell bench press'], ['body']],
  [['Led by Sam: legs'], [], ['body']],
  [['Supta Kurmasana · FRC prep (short)'], [], ['body']],
];

// [name, { pose, movement }] for routine names (null: none)
export const ROUTINE_CASES = [
  ['Marichyasana D · FRC prep (short)', { pose: 'Marichyasana D', movement: null }],
  ['Janu Sirsasana A · FRC prep (full)', { pose: 'Janu Sirsasana A', movement: null }],
  ['Sirsasana A · FRC prep (short)', { pose: 'Sirsasana A', movement: null }],
  ['Yoga Mudra, Padmasana, Utpluthih · FRC prep (short)', { pose: 'Yoga Mudra, Padmasana, Utpluthih', movement: null }],
  ['Hip External Rotation · FRC focus', { pose: null, movement: 'Hip External Rotation' }],
  ['Ankle Eversion · FRC focus', { pose: null, movement: 'Ankle & Foot Joint Eversion' }],
  ['Wrist Flexion · FRC focus', { pose: null, movement: 'Wrist Joint Flexion' }],
  ['Hip Extension · FRC focus', { pose: null, movement: 'Hip Extension' }],
  ['Push day', { pose: null, movement: null }],
  ['Supta Padangusthasana with friends', { pose: null, movement: null }],
];

// [custom exercise name, the joint movement it is found as (null: none)]
export const EXERCISE_CASES = [
  ['Ankle & Foot Joint Dorsiflexion PAILs & RAILs', 'Ankle Dorsiflexion'],
  ['Ankle & Foot Inversion Hovers', 'Ankle & Foot Joint Inversion'],
  ['Hip Joint External Rotation Lift-Offs', 'Hip External Rotation'],
  ['Hip Joint Internal Rotation', 'Hip Internal Rotation'],
  ['Hip Extension Passive Stretch', 'Hip Extension'],
  ['Spinal Rotation Axials', 'Spine Rotation'],
  ['Spine Lateral Flexion PNF', 'Spine Lateral Flexion'],
  ['Shoulder Adduction Hovers (second page)', 'Shoulder Adduction'],
  ['Wrist Joint Extension End Range Conditioning', 'Wrist Joint Extension'],
  ['Spine CARs', null],
  ['Hip CARs', null],
  ['barbell bench press', null],
];
