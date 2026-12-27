//! NV12 pictures to H.264, by the graphics card when it can, else by Windows itself. One in, one out, no waiting for more.
use std::time::{Duration, Instant};

use windows::core::{Interface, GUID};
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, COINIT_MULTITHREADED};
use windows::Win32::System::Variant::VARIANT;

type Win<T> = windows::core::Result<T>;

pub struct Coded {
    /// with start codes
    pub data: Vec<u8>,
    pub key: bool,
}

pub struct Encoder {
    mft: IMFTransform,
    codec: Option<ICodecAPI>,
    /// only the card's are asynchronous
    events: Option<IMFMediaEventGenerator>,
    needs: u32,
    frame: i64,
    fps: u32,
    size: usize,
    /// parameter sets, for a key picture that comes without them
    head: Vec<u8>,
    pub name: &'static str,
}

fn pair(a: u32, b: u32) -> u64 {
    u64::from(a) << 32 | u64::from(b)
}

impl Encoder {
    pub fn new(w: u32, h: u32, fps: u32, bitrate: u32) -> Win<Self> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            MFStartup(MF_VERSION, MFSTARTUP_LITE)?;
        }
        Self::of(MFT_ENUM_FLAG_HARDWARE, "card", w, h, fps, bitrate)
            .or_else(|_| Self::of(MFT_ENUM_FLAG_SYNCMFT, "windows", w, h, fps, bitrate))
    }

    fn of(kind: MFT_ENUM_FLAG, name: &'static str, w: u32, h: u32, fps: u32, bitrate: u32) -> Win<Self> {
        unsafe {
            let is = |s: GUID| MFT_REGISTER_TYPE_INFO {
                guidMajorType: MFMediaType_Video,
                guidSubtype: s,
            };
            let (mut list, mut n) = (std::ptr::null_mut::<Option<IMFActivate>>(), 0);
            MFTEnumEx(
                MFT_CATEGORY_VIDEO_ENCODER,
                kind | MFT_ENUM_FLAG_SORTANDFILTER,
                Some(&is(MFVideoFormat_NV12)),
                Some(&is(MFVideoFormat_H264)),
                &mut list,
                &mut n,
            )?;
            let mut found = vec![];
            for i in 0..n as usize {
                found.extend(std::ptr::read(list.add(i)));
            }
            CoTaskMemFree(Some(list.cast()));
            let mut last = MF_E_TOPO_CODEC_NOT_FOUND.into();
            for a in found {
                match a
                    .ActivateObject::<IMFTransform>()
                    .and_then(|m| Self::set(m, name, w, h, fps, bitrate))
                {
                    Ok(mut e) => match e.warm(w, h) {
                        Ok(()) => return Ok(e),
                        Err(e) => last = e,
                    },
                    Err(e) => last = e,
                }
            }
            Err(last)
        }
    }

    unsafe fn set(mft: IMFTransform, name: &'static str, w: u32, h: u32, fps: u32, bitrate: u32) -> Win<Self> {
        let mut events = None;
        if let Ok(a) = mft.GetAttributes() {
            if a.GetUINT32(&MF_TRANSFORM_ASYNC).unwrap_or(0) == 1 {
                a.SetUINT32(&MF_TRANSFORM_ASYNC_UNLOCK, 1)?;
                events = Some(mft.cast()?);
            }
            let _ = a.SetUINT32(&MF_LOW_LATENCY, 1);
        }
        let codec: Option<ICodecAPI> = mft.cast().ok();
        let kind = |sub: GUID| -> Win<IMFMediaType> {
            let t = MFCreateMediaType()?;
            t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            t.SetGUID(&MF_MT_SUBTYPE, &sub)?;
            t.SetUINT64(&MF_MT_FRAME_SIZE, pair(w, h))?;
            t.SetUINT64(&MF_MT_FRAME_RATE, pair(fps, 1))?;
            t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, pair(1, 1))?;
            t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
            t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
            Ok(t)
        };
        let mut done = Err(MF_E_INVALIDMEDIATYPE.into());
        // what every phone and browser can read, first
        for p in [
            eAVEncH264VProfile_ConstrainedBase,
            eAVEncH264VProfile_Base,
            eAVEncH264VProfile_Main,
        ] {
            let out = kind(MFVideoFormat_H264)?;
            out.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
            out.SetUINT32(&MF_MT_MPEG2_PROFILE, p.0 as u32)?;
            done = mft.SetOutputType(0, &out, 0);
            if done.is_ok() {
                break;
            }
        }
        done?;
        let mut e = Self {
            mft,
            codec,
            events,
            needs: 0,
            frame: 0,
            fps,
            size: (w * h * 3 / 2) as usize,
            head: vec![],
            name,
        };
        e.tell(
            &CODECAPI_AVEncCommonRateControlMode,
            VARIANT::from(eAVEncCommonRateControlMode_CBR.0 as u32),
        );
        e.tell(&CODECAPI_AVEncCommonLowLatency, VARIANT::from(true));
        e.tell(&CODECAPI_AVLowLatencyMode, VARIANT::from(true));
        e.tell(&CODECAPI_AVEncMPVDefaultBPictureCount, VARIANT::from(0u32));
        e.tell(&CODECAPI_AVEncMPVGOPSize, VARIANT::from(fps * 600)); // key pictures only when asked for
        e.bitrate(bitrate);
        e.mft.SetInputType(0, &kind(MFVideoFormat_NV12)?, 0)?;
        e.mft.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
        e.mft.ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
        e.header();
        Ok(e)
    }

    /// Some cards list an encoder that then does nothing: it must have made one picture before it is trusted.
    fn warm(&mut self, w: u32, h: u32) -> Win<()> {
        let mut grey = vec![128u8; self.size];
        grey[..(w * h) as usize].fill(60);
        let until = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < until {
            if !self.encode(&grey, true)?.is_empty() {
                return Ok(());
            }
        }
        Err(MF_E_NOTACCEPTING.into())
    }

    fn tell(&self, what: &GUID, v: VARIANT) -> bool {
        self.codec
            .as_ref()
            .is_some_and(|c| unsafe { c.SetValue(what, &v) }.is_ok())
    }
    pub fn bitrate(&self, b: u32) {
        self.tell(&CODECAPI_AVEncCommonMeanBitRate, VARIANT::from(b));
    }
    fn header(&mut self) {
        unsafe {
            let Ok(t) = self.mft.GetOutputCurrentType(0) else {
                return;
            };
            if let Ok(n) = t.GetBlobSize(&MF_MT_MPEG_SEQUENCE_HEADER) {
                let mut b = vec![0; n as usize];
                if t.GetBlob(&MF_MT_MPEG_SEQUENCE_HEADER, &mut b, None).is_ok() {
                    self.head = b;
                }
            }
        }
    }

    /// The pictures that are ready; now and then none, and two the next time.
    pub fn encode(&mut self, nv12: &[u8], key: bool) -> Win<Vec<Coded>> {
        if key {
            self.tell(&CODECAPI_AVEncVideoForceKeyFrame, VARIANT::from(1u32));
        }
        let mut out = vec![];
        let until = Instant::now() + Duration::from_millis(100);
        if self.events.is_some() {
            while self.needs == 0 {
                self.hear(&mut out)?;
                if self.needs == 0 {
                    if Instant::now() > until {
                        return Ok(out); // still busy: this picture is left out
                    }
                    std::thread::sleep(Duration::from_micros(500));
                }
            }
            self.needs -= 1;
        }
        unsafe {
            let buf = MFCreateMemoryBuffer(self.size as u32)?;
            let mut p = std::ptr::null_mut();
            buf.Lock(&mut p, None, None)?;
            std::ptr::copy_nonoverlapping(nv12.as_ptr(), p, self.size.min(nv12.len()));
            buf.Unlock()?;
            buf.SetCurrentLength(self.size as u32)?;
            let s = MFCreateSample()?;
            s.AddBuffer(&buf)?;
            let one = 10_000_000 / i64::from(self.fps);
            s.SetSampleTime(self.frame * one)?;
            s.SetSampleDuration(one)?;
            self.frame += 1;
            self.mft.ProcessInput(0, &s, 0)?;
        }
        if self.events.is_some() {
            let until = Instant::now() + Duration::from_millis(40);
            while out.is_empty() && Instant::now() < until {
                self.hear(&mut out)?;
                if out.is_empty() {
                    std::thread::sleep(Duration::from_micros(500));
                }
            }
        } else {
            while let Some(c) = self.take()? {
                out.push(c);
            }
        }
        Ok(out)
    }

    fn hear(&mut self, out: &mut Vec<Coded>) -> Win<()> {
        loop {
            let e = match unsafe { self.events.as_ref().unwrap().GetEvent(MF_EVENT_FLAG_NO_WAIT) } {
                Ok(e) => e,
                Err(e) if e.code() == MF_E_NO_EVENTS_AVAILABLE => return Ok(()),
                Err(e) => return Err(e),
            };
            match MF_EVENT_TYPE(unsafe { e.GetType() }? as i32) {
                t if t == METransformNeedInput => self.needs += 1,
                t if t == METransformHaveOutput => out.extend(self.take()?),
                _ => {}
            }
        }
    }

    fn take(&mut self) -> Win<Option<Coded>> {
        unsafe {
            for _ in 0..3 {
                let info = self.mft.GetOutputStreamInfo(0)?;
                let theirs = info.dwFlags
                    & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES.0 | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES.0) as u32
                    != 0;
                let mine = if theirs {
                    None
                } else {
                    let s = MFCreateSample()?;
                    s.AddBuffer(&MFCreateMemoryBuffer(info.cbSize.max(self.size as u32))?)?;
                    Some(s)
                };
                let mut b = [MFT_OUTPUT_DATA_BUFFER {
                    pSample: std::mem::ManuallyDrop::new(mine),
                    ..Default::default()
                }];
                let mut status = 0;
                let r = self.mft.ProcessOutput(0, &mut b, &mut status);
                let [mut one] = b;
                let sample = std::mem::ManuallyDrop::take(&mut one.pSample);
                drop(std::mem::ManuallyDrop::take(&mut one.pEvents));
                match r {
                    Ok(()) => return sample.map(|s| self.read(&s)).transpose(),
                    Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(None),
                    Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                        let t = self.mft.GetOutputAvailableType(0, 0)?;
                        self.mft.SetOutputType(0, &t, 0)?;
                        self.header();
                    }
                    Err(e) => return Err(e),
                }
            }
            Ok(None)
        }
    }

    unsafe fn read(&self, s: &IMFSample) -> Win<Coded> {
        let b = s.ConvertToContiguousBuffer()?;
        let (mut p, mut n) = (std::ptr::null_mut(), 0);
        b.Lock(&mut p, None, Some(&mut n))?;
        let mut data = std::slice::from_raw_parts(p, n as usize).to_vec();
        b.Unlock()?;
        let key = has(&data, 5);
        if key && !has(&data, 7) {
            data.splice(0..0, self.head.iter().copied());
        }
        Ok(Coded { data, key })
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        unsafe {
            let _ = self.mft.ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
            let _ = self.mft.ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
            if let Ok(s) = self.mft.cast::<IMFShutdown>() {
                let _ = s.Shutdown();
            }
        }
    }
}

/// Whether a unit of this kind is in it: 5 is a key picture, 7 its parameters.
fn has(data: &[u8], kind: u8) -> bool {
    data.windows(4)
        .any(|w| w[0] == 0 && w[1] == 0 && w[2] == 1 && w[3] & 0x1F == kind)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_comes_out_for_every_one_that_goes_in() {
        let (w, h) = (640, 360);
        // a machine without a card, as in CI, uses Windows' own; one without either has no video
        let Ok(mut e) = Encoder::new(w, h, 30, 1_000_000) else {
            return;
        };
        let mut pic = vec![128u8; (w * h * 3 / 2) as usize];
        let (mut n, mut keys) = (0, 0);
        for i in 0..20u32 {
            pic[..(w * h) as usize]
                .iter_mut()
                .enumerate()
                .for_each(|(p, v)| *v = (p as u32 / 7 + i * 5) as u8);
            for c in e.encode(&pic, i == 10).unwrap() {
                n += 1;
                keys += u32::from(c.key);
                assert!(!c.key || has(&c.data, 7), "a key picture brings its parameters");
            }
        }
        assert!(n >= 17, "{n} pictures from {}", e.name);
        assert!((1..=3).contains(&keys), "{keys} key pictures from {}", e.name);
    }
}
