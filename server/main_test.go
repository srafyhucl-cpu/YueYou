package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestConfigureTrustedProxiesUsesForwardedClientForLoopback(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	if err := configureTrustedProxies(router); err != nil {
		t.Fatal(err)
	}
	router.GET("/client-ip", func(c *gin.Context) {
		c.String(http.StatusOK, c.ClientIP())
	})

	req := httptest.NewRequest(http.MethodGet, "/client-ip", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Set("X-Forwarded-For", "198.51.100.7, 203.0.113.9")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK || w.Body.String() != "203.0.113.9" {
		t.Fatalf("status=%d body=%q, want forwarded client ip", w.Code, w.Body.String())
	}
}

func TestConfigureTrustedProxiesUsesLastRepeatedForwardedHeader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	if err := configureTrustedProxies(router); err != nil {
		t.Fatal(err)
	}
	router.GET("/client-ip", func(c *gin.Context) {
		c.String(http.StatusOK, c.ClientIP())
	})

	req := httptest.NewRequest(http.MethodGet, "/client-ip", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Add("X-Forwarded-For", "198.51.100.7")
	req.Header.Add("X-Forwarded-For", "203.0.113.9")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK || w.Body.String() != "203.0.113.9" {
		t.Fatalf("status=%d body=%q, want last repeated forwarded client ip", w.Code, w.Body.String())
	}
}

func TestConfigureTrustedProxiesIgnoresForwardedClientForUntrustedRemote(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	if err := configureTrustedProxies(router); err != nil {
		t.Fatal(err)
	}
	router.GET("/client-ip", func(c *gin.Context) {
		c.String(http.StatusOK, c.ClientIP())
	})

	req := httptest.NewRequest(http.MethodGet, "/client-ip", nil)
	req.RemoteAddr = "198.51.100.20:12345"
	req.Header.Set("X-Forwarded-For", "203.0.113.9")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)

	if w.Code != http.StatusOK || w.Body.String() != "198.51.100.20" {
		t.Fatalf("status=%d body=%q, want remote addr", w.Code, w.Body.String())
	}
}

func TestTTSHandlerRateLimitsPerClientBehindLoopbackProxy(t *testing.T) {
	router, _, _ := setupTTSTest(t)
	if err := configureTrustedProxies(router); err != nil {
		t.Fatal(err)
	}
	cfg.TTSIPLimitPerMin = 1
	body := `{"text":"代理限流回归","voice":"zh-CN-XiaoxiaoNeural"}`

	postAs := func(remoteAddr, forwardedFor string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/tts", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-YueYou-Install-ID", forwardedFor)
		req.RemoteAddr = remoteAddr
		req.Header.Add("X-Forwarded-For", "198.51.100.7")
		req.Header.Add("X-Forwarded-For", forwardedFor)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	firstA := postAs("127.0.0.1:1001", "203.0.113.10")
	secondA := postAs("127.0.0.1:1002", "203.0.113.10")
	firstB := postAs("127.0.0.1:1003", "203.0.113.11")

	if firstA.Code != http.StatusOK {
		t.Fatalf("first client A status = %d, body = %s", firstA.Code, firstA.Body.String())
	}
	if secondA.Code != http.StatusTooManyRequests {
		t.Fatalf("second client A status = %d, want 429", secondA.Code)
	}
	if firstB.Code != http.StatusOK {
		t.Fatalf("first client B status = %d, want independent quota", firstB.Code)
	}
}
