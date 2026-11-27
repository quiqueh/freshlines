// Features you can switch off by address, to compare with and without (each on unless switched off):
//   ?spray=0    the old spray and painted trace (no loose grains, no ragged trench in deep snow)
//   ?jump=0     the old jump (no load feel, no lip timing help)
//   ?expr=0     no hand on the snow in deep carves
//   ?ridden=0   no lines in the snow from the morning's riders or the people on the pistes
const params = new URLSearchParams(location.search);
const on = (k) => !/^(0|off|false)$/i.test(params.get(k) ?? '1');

export const FEATURES = {
  spray: on('spray'),
  jump: on('jump'),
  expr: on('expr'),
  ridden: on('ridden'),
};
