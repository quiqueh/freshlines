// Features you can switch off by address, to compare with and without (each on unless switched off):
//   ?spray=0    the old spray and painted trace (no loose grains, no ragged trench in deep snow)
//   ?jump=0     the old jump (no load feel, no lip timing help)
//   ?expr=0     no hand on the snow in deep carves
//   ?cam=0      the old Behind camera (falls back with speed; always level; no widening, no hand)
//   ?body=0     the old way of moving: hips, shoulders, head and arms all go with the board at once
//   ?joints=0   ...in that order, but the chest and hips without tilting, both arms alike, wrists stiff
//   ?belly=0    the jacket's front sinks in as the knees come up, as if he held his breath
//   ?feel=0     the board's old lean: the edge follows the stick, the same at any speed
//   ?legs=0     ...the new lean, but no legs under it: the board stuck to the snow, thrown off every bump
//   ?surface=0  the old snow: no ridges, ripples and crumbs with a shade of their own, sunlit snow almost white
//   ?finish=0   no finish: no glowing haze, soft glow, adapting exposure, film contrast or grain; drawn straight to the screen
//   ?dig=0      the old track: a painted groove, and in deep snow a trench drawn behind the board
//   ?cloud=0    the old flying snow: streaks and faint dust, gone in a second; no fine grains, no cloud that hangs
//   ?rider=new  the new riders (tasks/plan-rider.md), snowboarder and skier; today's until you choose them
//   ?late=0     with the new riders: the camera of today's, close behind every turn (late: it follows a little after, you swing across the picture)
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
  feel: on('feel'),
  legs: on('legs'),
  surface: on('surface'),
  finish: on('finish'),
  dig: on('dig'),
  cloud: on('cloud'),
  near: on('near'),
  newRider: params.get('rider') === 'new',
  late: params.has('late') ? on('late') : params.get('rider') === 'new',
};
