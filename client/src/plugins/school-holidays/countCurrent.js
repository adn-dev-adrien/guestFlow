// The sub-menu's count of « Fermetures & absences »: the periods not over (specs/pricing/closures-absences-split.md rule 1).
import { api } from '../sdk';

export default async function countCurrent() {
  const data = await api.getSchoolHolidays();
  return (data?.periods || []).filter((period) => period.status !== 'past').length;
}
