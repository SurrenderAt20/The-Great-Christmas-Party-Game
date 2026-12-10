// Teams. The admin creates the teams of a game (name, icon, max players); players then join one
// on their phone, and the admin can move people around. Every game has its own fixed teams.
// Without teams, everyone plays for themselves. Points always belong to a team.
//
//   games/<code>/teams/<teamId>    = { name, icon, max }       written by the admin
//   games/<code>/teamOf/<character> = <teamId>                 written by that player or the admin
//   games/<code>/scores/<teamId>    = number                   written by the admin
import { CHARACTERS, HOST } from "./characters.js?v=2";

export const TEAM_IDS = ["t1", "t2", "t3", "t4", "t5", "t6"];
const COLORS = { t1: "#e8b547", t2: "#e0566b", t3: "#8ec9e8", t4: "#c9a6f0", t5: "#7fd69a", t6: "#f29a4a" };
export const teamColor = (id) => COLORS[id] || "#a9cdbf";

export const ICONS = ["🎅", "🦌", "⛄", "👼", "🎄", "⭐", "🎁", "🔔", "🍪", "🧦", "❄️", "🍺", "🥃", "🔥", "👑", "🐷"];

// Every created team, in order, with its joined members. Members who left the game are skipped.
export function teamList(teams = {}, teamOf = {}, players = {}) {
  return TEAM_IDS.filter((id) => teams[id]).map((id) => ({
    id,
    name: teams[id].name,
    icon: teams[id].icon,
    max: teams[id].max,
    color: teamColor(id),
    members: CHARACTERS.map((c) => c.id).filter((c) => teamOf[c] === id && players[c]),
  }));
}

// Mostly the game is played without teams: everyone is their own team. Each character always gets
// the same team id then, so points stay with the right person if someone leaves and comes back.
export const soloTeamId = (id) => TEAM_IDS[CHARACTERS.findIndex((c) => c.id === id)] || null;

// The teams that play: created teams with someone on them. Without any, one team per player.
export function playingTeams(teams = {}, teamOf = {}, players = {}) {
  const list = teamList(teams, teamOf, players).filter((t) => t.members.length);
  if (list.length) return list;
  return CHARACTERS.filter((c) => players[c.id]).map((c) => ({
    id: soloTeamId(c.id),
    name: c.name,
    icon: "",
    max: 1,
    color: teamColor(soloTeamId(c.id)),
    members: [c.id],
    solo: true,
  }));
}

// The team a player's points go to, or null if they are not on one.
export function teamIdOf(id, teams, teamOf, players) {
  return playingTeams(teams, teamOf, players).find((t) => t.members.includes(id))?.id || null;
}

export const nameOf = (id) => [...CHARACTERS, HOST].find((c) => c.id === id)?.name || id;

export function nextFreeTeamId(teams = {}) {
  return TEAM_IDS.find((id) => !teams[id]) || null;
}

// "Kasper og Joni", "Kasper, Joni og Teis".
export function namesList(ids) {
  const names = ids.map(nameOf);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} og ${names.at(-1)}` : names[0] || "";
}

// "2 vs 2 vs 1" for the teams that have players.
export function formatLabel(list) {
  const sizes = list.map((t) => t.members.length).sort((a, b) => b - a);
  if (sizes.length < 2) return "";
  return sizes.every((s) => s === 1) ? "alle mod alle" : sizes.join(" vs ");
}
