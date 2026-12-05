// The six playable characters. The id is also the image file name and the database key.
export const CHARACTERS = [
  { id: "lasse", name: "Lasse" },
  { id: "niklas", name: "Niklas" },
  { id: "kasper", name: "Kasper" },
  { id: "ludvig", name: "Ludvig" },
  { id: "joni", name: "Joni" },
  { id: "teis", name: "Teis" },
];

export const imageFor = (id) => `img/characters/${id}.jpg`;
