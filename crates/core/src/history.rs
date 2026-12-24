//! The one-minute history files: gzip-compressed CSV.

use std::io::{BufRead, BufReader, Read, Write};

use flate2::{Compression, read::MultiGzDecoder, write::GzEncoder};

pub const HEADER: &str = "time,bid_o,bid_h,bid_l,bid_c,ask_o,ask_h,ask_l,ask_c,volume";

/// One minute. Prices are whole points (1.07112 is 107112), so nothing is lost to rounding.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Minute {
    /// Start of the minute, unix seconds, UTC.
    pub time: u32,
    /// Open, high, low, close.
    pub bid: [i32; 4],
    pub ask: [i32; 4],
    pub volume: u32,
}

/// Reads a compressed history file. Any damaged line is an error, never skipped.
pub fn read(file: impl Read, decimals: u32) -> Result<Vec<Minute>, String> {
    let mut minutes = stream(file, decimals)?.collect::<Result<Vec<_>, _>>()?;
    minutes.shrink_to_fit();
    Ok(minutes)
}

/// The same one minute at a time, for who doesn't need all of them at once. The first error is the end of it.
pub fn stream(file: impl Read, decimals: u32) -> Result<impl Iterator<Item = Result<Minute, String>>, String> {
    let mut reader = BufReader::with_capacity(1 << 16, MultiGzDecoder::new(file));
    let mut line = String::new();
    let failed = |e| format!("can't read the file: {e}");
    reader.read_line(&mut line).map_err(failed)?;
    if line.trim_end() != HEADER {
        return Err(format!("unexpected first line: {:?}", line.trim_end()));
    }
    let (mut number, mut previous, mut over) = (1, None, false);
    let mut minute = move || {
        line.clear();
        if reader.read_line(&mut line).map_err(failed)? == 0 {
            return Ok(None);
        }
        number += 1;
        let text = line.trim_end();
        let minute = parse_line(text, decimals).ok_or_else(|| format!("line {number} is damaged: {text:?}"))?;
        follows(previous.replace(minute.time), minute.time)?;
        Ok(Some(minute))
    };
    Ok(std::iter::from_fn(move || {
        let next = if over { None } else { minute().transpose() };
        over = matches!(next, Some(Err(_)));
        next
    }))
}

/// Writes a compressed history file, in the same format as the existing ones.
pub fn write<W: Write>(file: W, minutes: &[Minute], decimals: u32) -> std::io::Result<W> {
    write_each(file, minutes.iter().map(|m| Ok(*m)), decimals)
}

/// The same for minutes that come one at a time.
pub fn write_each<W: Write>(
    file: W,
    minutes: impl Iterator<Item = Result<Minute, String>>,
    decimals: u32,
) -> std::io::Result<W> {
    write_part(file, true, minutes, decimals)
}

/// A piece of a history file, compressed by itself. Written one after the other they are a whole file, if only the first
/// one begins with the line of names.
pub fn write_part<W: Write>(
    file: W,
    names: bool,
    minutes: impl Iterator<Item = Result<Minute, String>>,
    decimals: u32,
) -> std::io::Result<W> {
    let mut out = std::io::BufWriter::new(GzEncoder::new(file, Compression::default()));
    if names {
        writeln!(out, "{HEADER}")?;
    }
    for m in minutes {
        let m = m.map_err(std::io::Error::other)?;
        write!(out, "{}", m.time)?;
        for price in m.bid.iter().chain(&m.ask) {
            write!(out, ",{}", format_price(*price, decimals))?;
        }
        writeln!(out, ",{}", m.volume)?;
    }
    out.into_inner().map_err(|e| e.into_error())?.finish()
}

pub fn check_order(minutes: &[Minute]) -> Result<(), String> {
    let mut previous = None;
    minutes.iter().try_for_each(|m| follows(previous.replace(m.time), m.time))
}

fn follows(previous: Option<u32>, time: u32) -> Result<(), String> {
    if !time.is_multiple_of(60) {
        return Err(format!("time {time} isn't the start of a minute"));
    }
    match previous.filter(|previous| *previous >= time) {
        Some(previous) => Err(format!("time {time} comes after {previous}")),
        None => Ok(()),
    }
}

fn parse_line(line: &str, decimals: u32) -> Option<Minute> {
    let mut fields = line.split(',');
    let time = fields.next()?.parse().ok()?;
    let mut prices = [0; 8];
    for price in &mut prices {
        *price = parse_price(fields.next()?, decimals)?;
    }
    let volume = fields.next()?.parse().ok()?;
    if fields.next().is_some() {
        return None;
    }
    let [a, b, c, d, e, f, g, h] = prices;
    Some(Minute { time, bid: [a, b, c, d], ask: [e, f, g, h], volume })
}

fn parse_price(text: &str, decimals: u32) -> Option<i32> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    let missing = decimals.checked_sub(fraction.len() as u32)?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if whole.is_empty() || !digits(whole) || !digits(fraction) {
        return None;
    }
    let fraction: i32 = if fraction.is_empty() { 0 } else { fraction.parse().ok()? };
    whole.parse::<i32>().ok()?.checked_mul(10i32.pow(decimals))?.checked_add(fraction * 10i32.pow(missing))
}

fn format_price(price: i32, decimals: u32) -> String {
    let scale = 10i32.pow(decimals);
    let text = format!("{}.{:0width$}", price / scale, price % scale, width = decimals as usize);
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_keep_every_digit() {
        for (text, points) in [("1.10427", 110427), ("1.1048", 110480), ("1.00005", 100005), ("1", 100000)] {
            assert_eq!(parse_price(text, 5), Some(points));
            assert_eq!(format_price(points, 5), text);
        }
        for bad in ["", "1.123456", "-1.1", "1.1x", ".5", "1.+5"] {
            assert_eq!(parse_price(bad, 5), None, "{bad:?}");
        }
    }

    #[test]
    fn a_cut_off_file_is_an_error() {
        let minutes: Vec<_> = (0..500)
            .map(|i| Minute { time: i * 60, bid: [110000 + i as i32 * 7; 4], ask: [110010; 4], volume: i })
            .collect();
        let file = write(Vec::new(), &minutes, 5).unwrap();
        assert_eq!(read(&file[..], 5).unwrap(), minutes);
        assert!(read(&file[..file.len() / 2], 5).is_err());
    }
}
