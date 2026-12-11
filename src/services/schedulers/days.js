// Days for the schedulers that count in days (SM-2, FSRS), as Anki does: a
// day starts at `dayStartHour` local time (Anki's "next day starts at",
// 4am by default), so a card due "tomorrow" comes back at 4am, and a review
// at 1am still counts as the day before.
//
// Days are numbered from 1970-01-01 (the day number of a local date), so
// differences between them are whole days whatever the time zone or DST.

export const DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_DAY_START_HOUR = 4;

const dateNumber = (date) =>
	Math.round(
		Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY
	);

/** The number of the day `time` falls in. */
export function dayNumber(time, dayStartHour = DEFAULT_DAY_START_HOUR) {
	const date = new Date(time);
	const number = dateNumber(date);
	return date.getHours() < dayStartHour ? number - 1 : number;
}

/** When day `number` starts. */
export function dayStart(number, dayStartHour = DEFAULT_DAY_START_HOUR) {
	const date = new Date(number * DAY);
	return new Date(
		date.getUTCFullYear(),
		date.getUTCMonth(),
		date.getUTCDate(),
		dayStartHour
	).getTime();
}
