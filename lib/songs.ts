import "server-only";
import { getPool } from "./auth";
import { MODEL, type Song } from "./sonic";

const COLUMNS = `id, title, seconds, hash, embedding`;

export async function listSongs(userId: string): Promise<Song[]> {
  const { rows } = await getPool().query<Song>(
    `select ${COLUMNS} from song where "userId" = $1 and model = $2 order by "createdAt" desc, id`,
    [userId, MODEL],
  );
  return rows;
}

// Adding the same file again keeps one copy.
export async function addSong(userId: string, song: Omit<Song, "id">): Promise<Song> {
  const { rows } = await getPool().query<Song>(
    `insert into song ("userId", model, title, seconds, hash, embedding) values ($1, $2, $3, $4, $5, $6)
     on conflict ("userId", model, hash) do update set title = excluded.title, embedding = excluded.embedding
     returning ${COLUMNS}`,
    [userId, MODEL, song.title, song.seconds, song.hash, song.embedding],
  );
  return rows[0]!;
}

export async function removeSong(userId: string, id: string) {
  await getPool().query(`delete from song where "userId" = $1 and id::text = $2`, [userId, id]);
}
