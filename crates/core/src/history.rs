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
    let mut reader = BufReader::with_capacity(1 << 16, MultiGzDecoder::new(file));
    let mut line = String::new();
    let mut next = |line: &mut String| {
        line.clear();
        reader.read_line(line).map_err(|e| format!("can't read the file: {e}"))
    };
    next(&mut line)?;
    if line.trim_end() != HEADER {
        return Err(format!("unexpected first line: {:?}", line.trim_end()));
    }
    let mut minutes = Vec::new();
    while next(&mut line)? > 0 {
        let minute = parse_line(line.trim_end(), decimals)
            .ok_or_else(|| format!("line {} is damaged: {:?}", minutes.len() + 2, line.trim_end()))?;
        minutes.push(minute);
    }
    check_order(&minutes)?;
    minutes.shrink_to_fit();
    Ok(minutes)
}

/// Writes a compressed history file, in the same format as the existing ones.
pub fn write<W: Write>(file: W, minutes: &[Minute], decimals: u32) -> std::io::Result<W> {
    let mut out = std::io::BufWriter::new(GzEncoder::new(file, Compression::default()));
    writeln!(out, "{HEADER}")?;
    for m in minutes {
        write!(out, "{}", m.time)?;
        for price in m.bid.iter().chain(&m.ask) {
            write!(out, ",{}", format_price(*price, decimals))?;
        }
        writeln!(out, ",{}", m.volume)?;
    }
    out.into_inner().map_err(|e| e.into_error())?.finish()
}

pub fn check_order(minutes: &[Minute]) -> Result<(), String> {
    if let Some(m) = minutes.iter().find(|m| m.time % 60 != 0) {
        return Err(format!("time {} isn't the start of a minute", m.time));
    }
    match minutes.windows(2).find(|w| w[0].time >= w[1].time) {
        Some(w) => Err(format!("time {} comes after {}", w[1].time, w[0].time)),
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
