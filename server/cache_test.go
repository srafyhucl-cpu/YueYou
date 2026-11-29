package main

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestOSSExistCacheExpiresPositiveEntries(t *testing.T) {
	now := time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)
	cache := newOSSExistCache(func() time.Time { return now })

	cache.Store("books/xiyouji/001.txt")
	if !cache.Load("books/xiyouji/001.txt") {
		t.Fatal("entry should hit before TTL")
	}
	now = now.Add(ossExistCacheTTL)
	if cache.Load("books/xiyouji/001.txt") {
		t.Fatal("entry should expire at TTL boundary")
	}
}

func TestOSSExistCacheStaysBounded(t *testing.T) {
	now := time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)
	cache := newOSSExistCache(func() time.Time { return now })

	for i := 0; i < ossExistCacheMaxEntries; i++ {
		cache.Store(fmt.Sprintf("cache/%d", i))
	}
	if !cache.Load("cache/0") {
		t.Fatal("recently used entry should hit")
	}
	cache.Store("cache/overflow")
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if len(cache.entries) != ossExistCacheMaxEntries {
		t.Fatalf("cache size = %d, want %d", len(cache.entries), ossExistCacheMaxEntries)
	}
	if _, exists := cache.entries["cache/0"]; !exists {
		t.Fatal("recently used entry should not be evicted")
	}
	if _, exists := cache.entries["cache/1"]; exists {
		t.Fatal("least recently used entry should be evicted")
	}
}

func TestOSSExistCacheConcurrentAccessStaysBounded(t *testing.T) {
	cache := newOSSExistCache(time.Now)
	var wg sync.WaitGroup
	for worker := 0; worker < 16; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			for i := 0; i < 1000; i++ {
				key := fmt.Sprintf("cache/%d", (worker+i)%(ossExistCacheMaxEntries+100))
				cache.Store(key)
				cache.Load(key)
			}
		}(worker)
	}
	wg.Wait()

	cache.mu.Lock()
	defer cache.mu.Unlock()
	if len(cache.entries) > ossExistCacheMaxEntries {
		t.Fatalf("cache size = %d, exceeds %d", len(cache.entries), ossExistCacheMaxEntries)
	}
}

func TestTTSRateLimiterPrunesExpiredKeys(t *testing.T) {
	clock := &fakeTTSClock{now: time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)}
	store := newMemoryTTSRateLimitStore()
	limiter := newTTSRateLimiterWithClockAndStore(clock, store)

	if !limiter.allow("install:old", 1, time.Hour) {
		t.Fatal("old key should be allowed")
	}
	clock.Advance(time.Hour)
	if !limiter.allow("install:new", 1, time.Hour) {
		t.Fatal("new key should be allowed after prune")
	}
	if _, exists := store.windows["install:old"]; exists {
		t.Fatal("expired key should be pruned")
	}
}

func TestTTSRateLimiterThrottlesExpiredKeyScans(t *testing.T) {
	clock := &fakeTTSClock{now: time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)}
	store := &fakeTTSRateLimitStore{values: map[string]rateWindow{}}
	limiter := newTTSRateLimiterWithClockAndStore(clock, store)

	limiter.allow("install:first", 1, time.Hour)
	limiter.allow("install:second", 1, time.Hour)
	if store.prunes != 1 {
		t.Fatalf("prunes = %d, want 1 within throttle window", store.prunes)
	}
	clock.Advance(time.Minute)
	limiter.allow("install:third", 1, time.Hour)
	if store.prunes != 2 {
		t.Fatalf("prunes = %d, want 2 after throttle window", store.prunes)
	}
}

func TestTTSRateLimiterCapacityFailsClosed(t *testing.T) {
	clock := &fakeTTSClock{now: time.Date(2026, 11, 30, 8, 0, 0, 0, time.UTC)}
	store := newMemoryTTSRateLimitStore()
	for i := 0; i < ttsRateLimitMaxKeys; i++ {
		store.windows[fmt.Sprintf("install:%d", i)] = rateWindow{resetAt: clock.now.Add(time.Hour)}
	}
	limiter := newTTSRateLimiterWithClockAndStore(clock, store)

	if limiter.allow("install:new", 1, time.Hour) {
		t.Fatal("new key should fail closed when capacity is full")
	}
	if len(store.windows) != ttsRateLimitMaxKeys {
		t.Fatalf("active windows were evicted: size=%d", len(store.windows))
	}

	clock.Advance(time.Hour)
	if !limiter.allow("install:new", 1, time.Hour) {
		t.Fatal("new key should be allowed after expired windows are pruned")
	}
}

func TestTTSRateLimiterConcurrentAllowDoesNotExceedLimit(t *testing.T) {
	limiter := newTTSRateLimiter()
	var allowed atomic.Int32
	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if limiter.allow("ip:concurrent", 10, time.Minute) {
				allowed.Add(1)
			}
		}()
	}
	wg.Wait()
	if got := allowed.Load(); got != 10 {
		t.Fatalf("allowed = %d, want 10", got)
	}
}
