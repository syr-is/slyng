//! Times as the site writes them. The time itself always comes from the host.

/// Days since 1970-01-01 in the Gregorian calendar.
fn days(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

/// What `new Date(ms).toISOString()` gives.
pub fn to_iso(ms: f64) -> String {
    let ms = ms as i64;
    let (day, rest) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        doy - (153 * mp + 2) / 5 + 1,
        rest / 3_600_000,
        rest / 60_000 % 60,
        rest / 1000 % 60,
        rest % 1000
    )
}

/// Milliseconds since 1970 of a time such as `2027-01-01T00:00:00.000Z`. Parts of a millisecond
/// don't count, as in JavaScript. None for anything that isn't one.
pub fn parse(text: &str) -> Option<f64> {
    let bytes = text.as_bytes();
    let number = |from: usize, to: usize| -> Option<i64> {
        let part = bytes.get(from..to)?;
        part.iter().try_fold(0, |all, b| {
            b.is_ascii_digit().then(|| all * 10 + i64::from(b - b'0'))
        })
    };
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    let (hour, minute) = (number(11, 13)?, number(14, 16)?);
    let marks = [(4, b'-'), (7, b'-'), (10, b'T'), (13, b':')];
    if marks.iter().any(|&(at, mark)| bytes[at] != mark) {
        return None;
    }
    let (mut at, mut second, mut milli) = (16, 0, 0);
    if bytes.get(at) == Some(&b':') {
        second = number(17, 19)?;
        at = 19;
        if bytes.get(at) == Some(&b'.') {
            let digits = bytes[20..].iter().take_while(|b| b.is_ascii_digit());
            let count = digits.count();
            if count == 0 {
                return None;
            }
            for i in 0..3 {
                milli = milli * 10
                    + if i < count {
                        number(20 + i, 21 + i)?
                    } else {
                        0
                    };
            }
            at = 20 + count;
        }
    }
    let offset = match bytes.get(at)? {
        b'Z' if bytes.len() == at + 1 => 0,
        sign @ (b'+' | b'-') if bytes.len() == at + 6 && bytes[at + 3] == b':' => {
            let minutes = number(at + 1, at + 3)? * 60 + number(at + 4, at + 6)?;
            if *sign == b'-' {
                -minutes
            } else {
                minutes
            }
        }
        _ => return None,
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let length = match month {
        2 => 28 + i64::from(leap),
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return None,
    };
    if !(1..=length).contains(&day) || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let minutes = (days(year, month, day) * 24 + hour) * 60 + minute - offset;
    Some(((minutes * 60 + second) * 1000 + milli) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_it_writes() {
        for ms in [0., 951_827_696_789., 1_798_761_600_000., 4_107_542_399_999.] {
            assert_eq!(parse(&to_iso(ms)), Some(ms));
        }
        assert_eq!(to_iso(951_827_696_789.), "2000-02-29T12:34:56.789Z");
        assert_eq!(
            parse("2027-02-10T12:00:00+02:00"),
            parse("2027-02-10T10:00Z")
        );
        for odd in [
            "soon",
            "",
            "2027-02-30T00:00:00Z",
            "2027-01-01T00:00:00",
            "2027-01-01",
        ] {
            assert_eq!(parse(odd), None, "{odd}");
        }
    }
}
