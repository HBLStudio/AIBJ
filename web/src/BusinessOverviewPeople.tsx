import { rankedPeople, type OverviewPerson } from './businessOverviewModel'
import { RankList } from './BusinessOverviewRank'

export function PersonColumn({ title, people, color }: { title: string; people: OverviewPerson[]; color: string }) {
  return <RankList
    title={title}
    items={rankedPeople(people).map((person) => ({
      name: person.name,
      total: person.total,
      unionId: person.unionId,
      avatarUrl: person.avatarUrl,
    }))}
    color={color}
    showPeople
  />
}
