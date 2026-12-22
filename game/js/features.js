// Features you can switch off by address, to compare with and without (each on unless switched off):
//   ?spray=0    the old spray and painted trace (no loose grains, no ragged trench in deep snow)
//   ?jump=0     the old jump (no load feel, no lip timing help)
//   ?expr=0     no hand on the snow in deep carves
//   ?cam=0      the old Behind camera (falls back with speed; always level; no widening, no hand)
//   ?body=0     the old way of moving: hips, shoulders, head and arms all go with the board at once
//   ?joints=0   ...in that order, but the chest and hips without tilting, both arms alike, wrists stiff
//   ?belly=0    the jacket's front sinks in as the knees come up, as if he held his breath
//   ?near=0     no sharp shadow map around the rider (one wide map for everything, 34 cm a texel)
const params = new URLSearchParams(location.search);
const on = (k) => !/^(0|off|false)$/i.test(params.get(k) ?? '1');

export const FEATURES = {
  spray: on('spray'),
  jump: on('jump'),
  expr: on('expr'),
  cam: on('cam'),
  body: on('body'),
  joints: on('joints'),
  belly: on('belly'),
  near: on('near'),
};
