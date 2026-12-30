use crate::{
    grpc::{
        transfers_server::{Transfers, TransfersServer},
        News, Report, Status, Wake,
    },
    Pace,
};
use std::time::Duration;
use tokio::{sync::mpsc, time::Instant};
use tokio_stream::wrappers::{ReceiverStream, TcpListenerStream};
use tonic::{Request, Response, Streaming};

struct Api {
    heard: mpsc::Sender<(String, Report)>,
}

#[tonic::async_trait]
impl Transfers for Api {
    type ConnectStream = ReceiverStream<Result<Wake, tonic::Status>>;
    async fn connect(
        &self,
        request: Request<Streaming<Report>>,
    ) -> Result<Response<Self::ConnectStream>, tonic::Status> {
        let who = request
            .metadata()
            .get("authorization")
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        let mut reports = request.into_inner();
        // Answers only once it has heard something, like a Node server would.
        let first = reports.message().await?.unwrap();
        self.heard.send((who, first)).await.unwrap();
        let (wake, wakes) = mpsc::channel(1);
        wake.send(Ok(Wake {})).await.unwrap();
        Ok(Response::new(ReceiverStream::new(wakes)))
    }
}

#[tokio::test]
async fn reports_go_out_and_wakes_come_in() {
    let news = News::new();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(
        news.clone()
            .deliver(format!("http://{address}"), "secret".into()),
    );
    let (heard, mut hears) = mpsc::channel(10);
    tokio::spawn(
        tonic::transport::Server::builder()
            .add_service(TransfersServer::new(Api { heard }))
            .serve_with_incoming(TcpListenerStream::new(listener)),
    );

    // The connection ends after each wake, so the second round is a reconnect.
    for _ in 0..2 {
        let (who, report) = loop {
            news.report("t1", Status::Working, 40, Some(9));
            if let Ok(heard) = tokio::time::timeout(Duration::from_millis(100), hears.recv()).await
            {
                break heard.unwrap();
            }
        };
        // printf slyng-worker | openssl dgst -sha256 -hmac secret
        assert_eq!(
            who,
            "Bearer 139dc77f0f21bb66df3fbe077ca116244f8597dcdf83da49ea0f2aee94ca6852"
        );
        assert_eq!((report.progress, report.eta_seconds), (40, Some(9)));
        tokio::time::timeout(Duration::from_secs(5), news.wake.notified())
            .await
            .unwrap();
    }
}

#[test]
fn time_left_follows_the_current_speed() {
    let mut pace = Pace::default();
    let start = Instant::now();
    let at = |s| start + Duration::from_secs(s);
    assert_eq!(pace.eta(at(0), 0, 1000), None);
    assert_eq!(pace.eta(at(10), 100, 1000), Some(90));
    for s in 11..60 {
        pace.eta(at(s), 100 + (s - 10) * 2, 1000);
    }
    assert_eq!(pace.eta(at(60), 200, 1000), Some(400));
    assert_eq!(pace.eta(at(61), 1000, 1000), None);
}
