function getCurrentWeekString() {
    const d = new Date();
    const day = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - day);
    const year = d.getUTCFullYear();
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${year}-W${weekNo < 10 ? '0' + weekNo : weekNo}`;
}

function getLocalDateString(date) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
  return formatter.format(date || new Date());
}

function getLocalDayOfMonth(date) {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', day: 'numeric' });
  return parseInt(formatter.format(date || new Date()), 10);
}

function getLocalMonthString(date) {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' });
  return formatter.format(date || new Date());
}

function getDaysInLocalMonth(date) {
  const d = date || new Date();
  const formatterYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', year: 'numeric' });
  const formatterMonth = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', month: 'numeric' });
  const y = parseInt(formatterYear.format(d), 10);
  const m = parseInt(formatterMonth.format(d), 10);
  return new Date(y, m, 0).getDate();
}

module.exports = {
  getCurrentWeekString,
  getLocalDateString,
  getLocalDayOfMonth,
  getLocalMonthString,
  getDaysInLocalMonth
};
