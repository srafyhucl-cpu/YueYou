package main

import (
	"context"
	_ "embed"
	"fmt"
	"io"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
)

// xiyoujiCatalogJSON 在编译期嵌入目录文件，换版本时只需替换 data/xiyouji_catalog.json 并重新编译。
//
//go:embed data/xiyouji_catalog.json
var xiyoujiCatalogJSON []byte

// xiyoujiTotalChapters 总章节数，与客户端 BookConstants.defaultTotalChapters 严格对齐。
const xiyoujiTotalChapters = 100

var bookReadyCheck = checkBookChapterReady

func bookChapterObjectKey(chapterIndex int) string {
	return fmt.Sprintf("books/xiyouji/%03d.txt", chapterIndex+1)
}

// bookCatalogHandler 返回西游记目录（章节标题列表）。
//
// GET /api/v1/book/catalog?bookId=xiyouji
//
// 响应格式：{"status":"success","chapters":[{"title":"...","lineIndex":0}...]}
func bookCatalogHandler(c *gin.Context) {
	bookID := c.Query("bookId")
	if bookID != "xiyouji" {
		fail(c, 404, "书籍不存在")
		return
	}
	// 直接返回嵌入的 JSON，客户端按约定解析
	c.Data(200, "application/json; charset=utf-8", xiyoujiCatalogJSON)
}

// bookChapterHandler 派发章节 CDN 下载地址，遵循分离下载原则。
//
// POST /api/v1/book/chapter
// 请求体：{"bookId":"xiyouji","chapterIndex":0}
// 响应体：{"status":"success","url":"https://oss.../books/xiyouji/001.txt?Expires=...&Signature=..."}
//
// 客户端收到 URL 后自行 GET 下载章节正文，与 TTS 分离下载完全对齐。
func bookChapterHandler(c *gin.Context) {
	var req struct {
		BookID       string `json:"bookId"       binding:"required"`
		ChapterIndex int    `json:"chapterIndex"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		fail(c, 400, "参数错误")
		return
	}
	if req.BookID != "xiyouji" {
		fail(c, 404, "书籍不存在")
		return
	}
	if req.ChapterIndex < 0 || req.ChapterIndex >= xiyoujiTotalChapters {
		fail(c, 400, "章节索引越界")
		return
	}

	if ttsStore == nil {
		fail(c, http.StatusServiceUnavailable, "章节存储未就绪")
		return
	}

	// chapterIndex 0-based，OSS 文件名 1-based 三位补零。
	// 章节对象保持私有 ACL，客户端通过短效签名 URL 下载，避免公开桶 ACL 误配导致 403。
	objectKey := bookChapterObjectKey(req.ChapterIndex)
	if !ttsStore.Exists(objectKey) {
		fail(c, http.StatusNotFound, "章节内容不存在")
		return
	}
	url, err := ttsStore.SignedGetURL(objectKey, cfg.BookSignedURLTTL)
	if err != nil {
		log.Printf("[Book] 章节签名失败: index=%d error=%T", req.ChapterIndex, err)
		fail(c, http.StatusInternalServerError, "章节下载地址生成失败")
		return
	}

	// 签名 URL 包含临时凭据，不写入日志；只记录章节索引和对象键。
	log.Printf("[Book] 派发章节: index=%d key=%s", req.ChapterIndex, objectKey)

	ok(c, gin.H{
		"status": "success",
		"url":    url,
	})
}

// checkBookChapterReady 通过真实签名 GET 验证核心章节链路，避免只检查目录或 OSS 标记。
func checkBookChapterReady(ctx context.Context) error {
	return checkBookChapterReadyWithClient(ctx, http.DefaultClient)
}

func checkBookChapterReadyWithClient(ctx context.Context, client *http.Client) error {
	if ttsStore == nil {
		return fmt.Errorf("oss store not initialized")
	}
	signedURL, err := ttsStore.SignedGetURL(bookChapterObjectKey(0), cfg.BookSignedURLTTL)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, signedURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Range", "bytes=0-0")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return fmt.Errorf("book chapter smoke status %d", resp.StatusCode)
	}
	var first [1]byte
	if _, err := io.ReadFull(resp.Body, first[:]); err != nil {
		return err
	}
	return nil
}
