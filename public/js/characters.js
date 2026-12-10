// The five playable characters. The id is also the image file name and the database key.
export const CHARACTERS = [
  { id: "niklas", name: "Niklas" },
  { id: "kasper", name: "Kasper" },
  { id: "ludvig", name: "Ludvig" },
  { id: "joni", name: "Joni" },
  { id: "teis", name: "Teis" },
];

// Lasse is the game master: never a player, but his card always stands up on the big screen.
export const HOST = { id: "lasse", name: "Lasse" };

export const imageFor = (id) => `img/characters/${id}.jpg`;
