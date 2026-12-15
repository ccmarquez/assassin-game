/** Strike feed thumbnail: the attacker's avatar with the target's overlapping it. */
export default function FeedDuel({ attacker, target }) {
  return (
    <div className="feed-duel">
      <img src={attacker?.avatar} alt="" />
      <img className="victim" src={target?.avatar} alt="" />
    </div>
  );
}
